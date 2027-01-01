"""Work that lasts only as long as the page waits for it."""

import asyncio

from fastapi import HTTPException, Request

LIMIT_SECONDS = 120


async def while_connected(work, connection: Request):
    """Await ``work`` and cancel it when the client goes away."""
    task = asyncio.create_task(asyncio.wait_for(work, timeout=LIMIT_SECONDS))
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=0.2)
            if not task.done() and await connection.is_disconnected():
                raise HTTPException(499, "Analysis cancelled by client")
        return await task
    finally:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)
