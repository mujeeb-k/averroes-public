"""Spaces CRUD endpoints."""
from fastapi import APIRouter, Depends, HTTPException

from app.middleware.auth import enforce_rate_limit, get_current_user_id
from app.models.schemas import SpaceCreate, SpaceOut, SpaceUpdate
from app.repositories.space import space_repo

router = APIRouter(prefix="/api/spaces", tags=["spaces"])


@router.post("", response_model=SpaceOut)
async def create_space(
    req: SpaceCreate,
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Create a new space."""
    space = await space_repo.create(
        user_id=user_id,
        name=req.name,
    )
    return SpaceOut(**space, conversation_count=0)


@router.get("", response_model=list[SpaceOut])
async def list_spaces(user_id: str = Depends(get_current_user_id)):
    """List all spaces for the current user."""
    spaces = await space_repo.list_for_user(user_id)
    return [SpaceOut(**s) for s in spaces]


@router.patch("/{space_id}", response_model=SpaceOut)
async def update_space(
    space_id: str,
    req: SpaceUpdate,
    user_id: str = Depends(get_current_user_id),
):
    """Rename a space."""
    space = await space_repo.update(space_id, user_id, req.name)
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")
    return SpaceOut(**space, conversation_count=0)


@router.delete("/{space_id}")
async def delete_space(
    space_id: str,
    user_id: str = Depends(get_current_user_id),
):
    """Delete a space (conversations are unlinked, not deleted)."""
    deleted = await space_repo.delete(space_id, user_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Space not found")
    return {"status": "deleted"}
