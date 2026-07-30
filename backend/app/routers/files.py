"""File upload and parsing endpoints."""
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from app.config import settings
from app.middleware.auth import enforce_rate_limit, get_current_user_id
from app.models.database import get_db
from app.models.schemas import FileOut
from app.repositories.conversation import conversation_repo
from app.services.file_parser import parse_file

router = APIRouter(prefix="/api/files", tags=["files"])


@router.post("/upload", response_model=FileOut)
async def upload_file(
    conversation_id: str,
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user_id),
    _: None = Depends(enforce_rate_limit),
):
    """Upload and parse a file for a conversation."""
    convo = await conversation_repo.get(conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided")

    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in settings.allowed_file_types:
        raise HTTPException(
            status_code=400,
            detail=f"File type '{ext}' not supported. Allowed: {', '.join(settings.allowed_file_types)}",
        )

    file_bytes = await file.read()
    max_bytes = settings.max_file_size_mb * 1024 * 1024
    if len(file_bytes) > max_bytes:
        raise HTTPException(
            status_code=400,
            detail=f"File too large. Maximum size is {settings.max_file_size_mb}MB.",
        )

    try:
        parsed = parse_file(file.filename, file_bytes)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    file_id = str(uuid.uuid4())
    db = await get_db()
    try:
        await db.execute(
            "INSERT INTO files (id, conversation_id, name, file_type, content, size_bytes) VALUES (?, ?, ?, ?, ?, ?)",
            (file_id, conversation_id, parsed["name"], parsed["file_type"], parsed["content"], parsed["size_bytes"]),
        )
        await db.commit()
        rows = await db.execute_fetchall(
            "SELECT id, conversation_id, name, file_type, size_bytes, created_at FROM files WHERE id = ?",
            (file_id,),
        )
        return FileOut(**dict(rows[0]))
    finally:
        await db.close()


@router.get("/{conversation_id}")
async def list_files(
    conversation_id: str,
    user_id: str = Depends(get_current_user_id),
) -> list[FileOut]:
    """List files for a conversation."""
    convo = await conversation_repo.get(conversation_id, user_id)
    if not convo:
        raise HTTPException(status_code=404, detail="Conversation not found")

    db = await get_db()
    try:
        rows = await db.execute_fetchall(
            "SELECT id, conversation_id, name, file_type, size_bytes, created_at FROM files WHERE conversation_id = ?",
            (conversation_id,),
        )
        return [FileOut(**dict(r)) for r in rows]
    finally:
        await db.close()


@router.delete("/{file_id}")
async def delete_file(
    file_id: str,
    user_id: str = Depends(get_current_user_id),
):
    """Detach and delete a file from its conversation."""
    db = await get_db()
    try:
        rows = await db.execute_fetchall(
            """SELECT f.id, f.conversation_id FROM files f
               JOIN conversations c ON c.id = f.conversation_id
               WHERE f.id = ? AND c.user_id = ?""",
            (file_id, user_id),
        )
        if not rows:
            raise HTTPException(status_code=404, detail="File not found")
        await db.execute("DELETE FROM files WHERE id = ?", (file_id,))
        await db.commit()
        return {"status": "deleted"}
    finally:
        await db.close()
