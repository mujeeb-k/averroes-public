"""Main chat endpoints with SSE streaming."""
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from app.config import settings
from app.middleware.auth import enforce_rate_limit, get_current_user_id
from app.middleware.sanitize import sanitize_llm_output
from app.models.schemas import ChatRequest, MessageOut
from app.prompts.assistant import build_assistant_prompt
from app.repositories.conversation import conversation_repo, file_repo, message_repo
from app.services.llm import chat, stream_chat

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("/stream")
async def stream_chat_endpoint(
    req: ChatRequest,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Stream a chat response via SSE."""
    convo = await conversation_repo.get(req.conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    await message_repo.create(req.conversation_id, "user", req.message)

    messages = await message_repo.list_for_conversation(req.conversation_id)
    chat_messages = [{"role": m["role"], "content": m["content"]} for m in messages]
    files = await file_repo.list_for_conversation(req.conversation_id)
    system_prompt = build_assistant_prompt(files=files or None)

    async def event_stream():
        full_response = ""
        try:
            async for chunk in stream_chat(
                chat_messages,
                system_prompt,
                max_tokens=settings.chat_max_tokens,
            ):
                full_response += chunk
                yield f"data: {json.dumps({'type': 'chunk', 'content': chunk})}\n\n"

            sanitized = sanitize_llm_output(full_response)
            saved_msg = await message_repo.create(req.conversation_id, "assistant", sanitized)
            yield f"data: {json.dumps({'type': 'done', 'message_id': saved_msg['id']})}\n\n"

            all_msgs = await message_repo.list_for_conversation(req.conversation_id)
            if len(all_msgs) == 2:
                try:
                    title = await _generate_title(req.message, sanitized)
                    await conversation_repo.update(
                        req.conversation_id, user_id, title=title
                    )
                    yield f"data: {json.dumps({'type': 'title', 'title': title})}\n\n"
                except Exception as e:
                    logger.warning(f"Title generation failed: {e}")

        except Exception as e:
            logger.error(f"Stream error: {e}")
            yield f"data: {json.dumps({'type': 'error', 'message': 'An error occurred generating the response.'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{conversation_id}/messages")
async def get_messages(
    conversation_id: str,
    user_id: str = Depends(get_current_user_id),
) -> list[MessageOut]:
    """Get all messages for a conversation."""
    convo = await conversation_repo.get(conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    messages = await message_repo.list_for_conversation(conversation_id)
    return [MessageOut(**m) for m in messages]


_TITLE_SYSTEM_PROMPT = (
    "Generate a short conversation title (3-6 words) based on the user's message "
    "and the AI's response. Return ONLY the title, no quotes, no punctuation at the end, "
    "no explanation. Examples: 'Python Quicksort Implementation', 'Email Draft for Team', "
    "'React Auth Best Practices'."
)


async def _generate_title(user_message: str, assistant_response: str) -> str:
    """Generate a short title from the first exchange using the LLM."""
    messages = [
        {"role": "user", "content": user_message},
        {"role": "assistant", "content": assistant_response[:500]},
        {"role": "user", "content": "Generate a title for this conversation."},
    ]
    title = await chat(messages, _TITLE_SYSTEM_PROMPT)
    title = title.strip().strip('"').strip("'")
    if len(title) > 60:
        title = title[:57] + "..."
    return title
