"""Who may call the service: only a window of this session, only from a known page."""

import hmac

from fastapi import Depends, HTTPException, Request

from vera.config import TOKEN

ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
]


def same_token(value):
    return hmac.compare_digest(value, TOKEN)


async def authorized(request: Request):
    if not same_token(request.headers.get("authorization", "").removeprefix("Bearer ")):
        raise HTTPException(401, "Local session authentication required")
    origin = request.headers.get("origin")
    if origin and origin not in ORIGINS:
        raise HTTPException(403, "Origin is not allowed")


private = [Depends(authorized)]
