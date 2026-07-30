"""Conversation CRUD and search endpoints."""
from fastapi import APIRouter, Depends, HTTPException

from app.middleware.auth import enforce_rate_limit, get_current_user_id
from app.models.schemas import (
    ConversationCreate,
    ConversationOut,
    ConversationUpdate,
    SearchRequest,
    SearchResult,
)
from app.repositories.conversation import conversation_repo

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


@router.post("", response_model=ConversationOut)
async def create_conversation(
    req: ConversationCreate,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Create a new conversation."""
    convo = await conversation_repo.create(
        user_id=user_id,
        title=req.title,
        mode=req.mode.value,
        space_id=req.space_id,
    )
    return ConversationOut(**convo, message_count=0, last_message_preview=None)


@router.get("", response_model=list[ConversationOut])
async def list_conversations(
    space_id: str | None = None,
    user_id: str = Depends(get_current_user_id),
):
    """List all conversations for the current user."""
    convos = await conversation_repo.list_for_user(user_id, space_id)
    return [ConversationOut(**c) for c in convos]


@router.get("/{conversation_id}", response_model=ConversationOut)
async def get_conversation(
    conversation_id: str,
    user_id: str = Depends(get_current_user_id),
):
    """Get a specific conversation."""
    convo = await conversation_repo.get(conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return ConversationOut(**convo, message_count=0, last_message_preview=None)


@router.patch("/{conversation_id}", response_model=ConversationOut)
async def update_conversation(
    conversation_id: str,
    req: ConversationUpdate,
    user_id: str = Depends(get_current_user_id),
):
    """Update a conversation (rename, move to space, mode)."""
    fields = req.model_dump(exclude_none=True)
    if "mode" in fields and hasattr(fields["mode"], "value"):
        fields["mode"] = fields["mode"].value
    if not fields:
        raise HTTPException(status_code=400, detail="No fields to update")

    convo = await conversation_repo.update(conversation_id, user_id, **fields)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return ConversationOut(**convo, message_count=0, last_message_preview=None)


@router.delete("/{conversation_id}")
async def delete_conversation(
    conversation_id: str,
    user_id: str = Depends(get_current_user_id),
):
    """Delete a conversation and all its messages."""
    deleted = await conversation_repo.delete(conversation_id, user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return {"status": "deleted"}


@router.post("/search", response_model=list[SearchResult])
async def search_conversations(
    req: SearchRequest,
    user_id: str = Depends(get_current_user_id),
):
    """Search across all conversations."""
    results = await conversation_repo.search(user_id, req.query, req.limit)
    return [SearchResult(**r) for r in results]
