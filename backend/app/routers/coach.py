"""Commentator coaching endpoints — regular mode and 0-to-1 workshop."""
import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from app.config import settings
from app.middleware.auth import enforce_rate_limit, get_current_user_id
from app.middleware.sanitize import sanitize_llm_output
from app.models.schemas import (
    CoachMessageOut,
    CoachRequest,
    RatingCreate,
    RatingOut,
    WorkshopSendRequest,
)
from app.prompts.coach import build_coach_prompt, build_workshop_prompt
from app.repositories.conversation import (
    coach_message_repo,
    conversation_repo,
    file_repo,
    message_repo,
    rating_repo,
)
from app.routers.chat import _generate_title
from app.services.llm import stream_chat

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/coach", tags=["coach"])


def _extract_refined_prompt(text: str) -> str | None:
    """Extract refined prompt from model output.

    Tries multiple patterns in order of specificity because the model doesn't
    always use exact ---PROMPT---/---END--- delimiters despite being instructed to.
    """
    match = re.search(r"---PROMPT---\s*([\s\S]*?)\s*---END---", text)
    if match:
        return match.group(1).strip()
    match = re.search(
        r"---\s*PROMPT\s*---\s*([\s\S]*?)\s*---\s*END\s*---",
        text,
        re.IGNORECASE,
    )
    if match:
        return match.group(1).strip()
    match = re.search(
        r"\*{0,2}[Rr]efined\s+[Pp]rompt\*{0,2}[:\s]*\n([\s\S]+?)(?:\n\n|\[WORKSHOP_READY\]|$)",
        text,
    )
    if match:
        return match.group(1).strip()
    return None


def _build_rated_examples(
    ratings: list[dict], coach_messages: list[dict]
) -> list[dict]:
    """Join ratings with their coach messages to produce rated example dicts."""
    msg_by_id = {cm["id"]: cm for cm in coach_messages}

    liked, disliked = [], []
    for r in ratings:
        cm = msg_by_id.get(r["coach_message_id"])
        if not cm:
            continue
        entry = {
            "observation": cm["coach_response"][:300],
            "rating": r["rating"],
        }
        if r["rating"] > 0:
            liked.append(entry)
        elif r["rating"] < 0:
            disliked.append(entry)

    return liked[-3:] + disliked[-2:]


@router.post("/respond")
async def coach_respond(
    req: CoachRequest,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Get coaching feedback from The Commentator (streaming)."""
    convo = await conversation_repo.get(req.conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    messages = await message_repo.list_for_conversation(req.conversation_id)
    conv_messages = [{"role": m["role"], "content": m["content"]} for m in messages]

    all_coach = await coach_message_repo.list_for_conversation(req.conversation_id)
    workshop_messages = [c for c in all_coach if c["coach_type"] == "workshop"]

    is_auto = req.coach_type.value == "auto"
    prior_coach = [c for c in all_coach if c["coach_type"] in ("auto", "manual")]
    commentator_messages = prior_coach[-4:] if is_auto else prior_coach[-10:]

    files = await file_repo.list_for_conversation(req.conversation_id)

    ratings = await rating_repo.list_for_conversation(req.conversation_id)
    rated_examples = _build_rated_examples(ratings, all_coach) if ratings else []

    system_prompt = build_coach_prompt(
        files=files or None,
        conversation_messages=conv_messages,
        workshop_messages=workshop_messages,
        commentator_messages=commentator_messages,
        rated_examples=rated_examples,
    )

    trigger = (
        "Write a brief OBSERVATION on the user's latest prompt quality. "
        "Only add [OFFER_REFINED_PROMPT] plus a refined prompt if the ask is severely "
        "underspecified for its scope. Finish every sentence. Keep it short."
        if is_auto
        else req.message
    )
    coach_messages = [{"role": "user", "content": trigger}]

    async def event_stream():
        full_response = ""
        try:
            async for chunk in stream_chat(
                coach_messages,
                system_prompt,
                model=settings.coach_model,
                max_tokens=settings.coach_max_tokens,
            ):
                full_response += chunk
                yield f"data: {json.dumps({'type': 'chunk', 'content': chunk})}\n\n"

            sanitized = sanitize_llm_output(full_response)
            refined_prompt_text = _extract_refined_prompt(full_response)
            # Freestyle: only surface a "Use in chat" card when the model
            # explicitly offers one. Prevents always-on prompt rewrites and
            # invented-detail cards after every reply.
            if "[OFFER_REFINED_PROMPT]" not in full_response:
                refined_prompt_text = None
            saved = await coach_message_repo.create(
                conversation_id=req.conversation_id,
                coach_type=req.coach_type.value,
                coach_response=sanitized,
                user_prompt=req.message,
            )
            yield f"data: {json.dumps({'type': 'done', 'coach_message_id': saved['id'], 'refined_prompt': refined_prompt_text})}\n\n"

        except Exception as e:
            logger.error(f"Coach stream error: {e}")
            # Persist partial output so a timeout doesn't erase a half-written observation
            if full_response.strip():
                try:
                    sanitized = sanitize_llm_output(full_response)
                    refined_prompt_text = _extract_refined_prompt(full_response)
                    if "[OFFER_REFINED_PROMPT]" not in full_response:
                        refined_prompt_text = None
                    saved = await coach_message_repo.create(
                        conversation_id=req.conversation_id,
                        coach_type=req.coach_type.value,
                        coach_response=sanitized,
                        user_prompt=req.message,
                    )
                    yield f"data: {json.dumps({'type': 'done', 'coach_message_id': saved['id'], 'refined_prompt': refined_prompt_text, 'partial': True})}\n\n"
                    return
                except Exception as save_err:
                    logger.error(f"Failed to save partial coach response: {save_err}")
            yield f"data: {json.dumps({'type': 'error', 'message': 'Coaching interrupted — try again.'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/workshop")
async def workshop_respond(
    req: CoachRequest,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Workshop mode (0-to-1): The Commentator helps refine a prompt."""
    convo = await conversation_repo.get(req.conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    coach_history = await coach_message_repo.list_for_conversation(req.conversation_id)
    workshop_history = [c for c in coach_history if c["coach_type"] == "workshop"]

    ws_messages = []
    for wm in workshop_history:
        if wm["user_prompt"]:
            ws_messages.append({"role": "user", "content": wm["user_prompt"]})
        ws_messages.append({"role": "assistant", "content": wm["coach_response"]})

    ws_messages.append({"role": "user", "content": req.message})

    files = await file_repo.list_for_conversation(req.conversation_id)
    system_prompt = build_workshop_prompt(files=files or None)

    async def event_stream():
        full_response = ""
        try:
            async for chunk in stream_chat(
                ws_messages,
                system_prompt,
                max_tokens=settings.coach_max_tokens,
            ):
                full_response += chunk
                yield f"data: {json.dumps({'type': 'chunk', 'content': chunk})}\n\n"

            sanitized = sanitize_llm_output(full_response)
            refined_prompt_text = _extract_refined_prompt(full_response)

            # Workshop is ready only on exchange 2+ when the model marks READY
            # and we successfully extracted a prompt. Do not treat a stray
            # delimiter block on exchange 1 as completion.
            prior_exchanges = len(workshop_history)
            is_ready = (
                prior_exchanges >= 1
                and "[WORKSHOP_READY]" in full_response
                and refined_prompt_text is not None
            )

            saved = await coach_message_repo.create(
                conversation_id=req.conversation_id,
                coach_type="workshop",
                coach_response=sanitized,
                user_prompt=req.message,
            )

            yield f"data: {json.dumps({'type': 'done', 'coach_message_id': saved['id'], 'workshop_ready': is_ready, 'refined_prompt': refined_prompt_text if is_ready else None})}\n\n"

            if len(workshop_history) == 0:
                try:
                    title = await _generate_title(req.message, sanitized)
                    await conversation_repo.update(
                        req.conversation_id, user_id, title=title
                    )
                    yield f"data: {json.dumps({'type': 'title', 'title': title})}\n\n"
                except Exception as e:
                    logger.warning(f"Workshop title generation failed: {e}")

        except Exception as e:
            logger.error(f"Workshop stream error: {e}")
            if full_response.strip():
                try:
                    sanitized = sanitize_llm_output(full_response)
                    saved = await coach_message_repo.create(
                        conversation_id=req.conversation_id,
                        coach_type="workshop",
                        coach_response=sanitized,
                        user_prompt=req.message,
                    )
                    yield f"data: {json.dumps({'type': 'done', 'coach_message_id': saved['id'], 'workshop_ready': False, 'refined_prompt': None, 'partial': True})}\n\n"
                    return
                except Exception as save_err:
                    logger.error(f"Failed to save partial workshop response: {save_err}")
            yield f"data: {json.dumps({'type': 'error', 'message': 'Workshop interrupted — try again.'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/workshop/send")
async def workshop_send_to_chat(
    req: WorkshopSendRequest,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Mark workshop complete and flip conversation mode back to regular."""
    convo = await conversation_repo.get(req.conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    await conversation_repo.update(req.conversation_id, user_id, mode="regular")

    return {"status": "ok", "refined_prompt": req.refined_prompt}


@router.get("/{conversation_id}/messages")
async def get_coach_messages(
    conversation_id: str,
    user_id: str = Depends(get_current_user_id),
) -> list[CoachMessageOut]:
    """Get all coaching messages for a conversation."""
    convo = await conversation_repo.get(conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    messages = await coach_message_repo.list_for_conversation(conversation_id)
    ratings = await rating_repo.list_for_conversation(conversation_id)
    rating_map = {r["coach_message_id"]: r["rating"] for r in ratings}

    out: list[CoachMessageOut] = []
    for m in messages:
        refined = _extract_refined_prompt(m["coach_response"])
        # Workshop rows always expose an extracted prompt; freestyle only when offered.
        if m["coach_type"] != "workshop" and "[OFFER_REFINED_PROMPT]" not in (m["coach_response"] or ""):
            refined = None
        out.append(
            CoachMessageOut(
                **m,
                refined_prompt=refined,
                rating=rating_map.get(m["id"]),
            )
        )
    return out


@router.post("/rate")
async def rate_coaching(
    req: RatingCreate,
    user_id: str = Depends(get_current_user_id),
) -> RatingOut:
    """Rate a coaching message (thumbs up/down)."""
    coach_msg = await coach_message_repo.get(req.coach_message_id)
    if not coach_msg:
        raise HTTPException(status_code=404, detail="Coach message not found")

    convo = await conversation_repo.get(coach_msg["conversation_id"], user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Coach message not found")

    saved = await rating_repo.create(
        conversation_id=coach_msg["conversation_id"],
        coach_message_id=req.coach_message_id,
        rating=req.rating,
        feedback=req.feedback,
    )
    return RatingOut(**saved)
