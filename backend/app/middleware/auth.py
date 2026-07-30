"""Anonymous session identity for the public demo.

Each browser gets a UUID stored in localStorage and sent as X-Session-Id.
That UUID is the user_id for ownership checks — no signup, but visitors
no longer share one global demo-user bucket.
"""
from __future__ import annotations

import re
import uuid

from fastapi import Header, HTTPException, Request

from app.middleware.rate_limit import get_rate_limit_key, rate_limiter

_SESSION_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.IGNORECASE,
)


async def get_current_user_id(
    x_session_id: str | None = Header(default=None, alias="X-Session-Id"),
) -> str:
    """Resolve the anonymous session id used as user_id."""
    if not x_session_id or not _SESSION_RE.match(x_session_id.strip()):
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid session. Refresh the page to continue.",
        )
    return str(uuid.UUID(x_session_id.strip()))


async def enforce_rate_limit(request: Request) -> None:
    """Rate-limit by client IP so one visitor cannot starve the shared demo."""
    ip = await get_rate_limit_key(request)
    rate_limiter.check(f"ip:{ip}")
