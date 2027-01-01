"""Health, engines, background jobs and the event stream."""

import asyncio

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect

from vera import __version__, jobs, runtime
from vera.api.guard import ORIGINS, private, same_token
from vera.engines.discovery import discover
from vera.events import emit, subscribers

router = APIRouter(prefix="/api", dependencies=private)
socket_router = APIRouter(prefix="/api")
HEARTBEAT_SECONDS = 20


@router.get("/health")
async def health():
    return {"status": "ok", "version": __version__, "local_only": True}


@router.get("/engines")
async def engines():
    return await discover()


@router.get("/jobs")
async def list_jobs():
    return await asyncio.to_thread(runtime.store.jobs)


@router.post("/jobs/{job_id}/cancel")
async def cancel_job(job_id: str):
    if not jobs.cancel(job_id):
        raise HTTPException(409, "Job is no longer running")
    return {"cancelled": True}


@router.post("/shutdown")
async def shut_down(request: Request):
    stop = getattr(request.app.state, "request_shutdown", None)
    if stop is None:
        raise HTTPException(409, "Service lifecycle is managed by its host")
    await emit({"type": "shutdown"})
    asyncio.get_running_loop().call_later(0.1, stop)
    return {"stopping": True}


async def _authenticated(websocket):
    """The development proxy sends the token as a header, the desktop page as the first message.

    A browser cannot add headers to a WebSocket, and a token in the URL would end up in logs.
    """
    if same_token(websocket.headers.get("authorization", "").removeprefix("Bearer ")):
        return True
    try:
        message = await asyncio.wait_for(websocket.receive_json(), 3)
        return same_token(str(message.get("token", "")))
    except (TimeoutError, ValueError, AttributeError):
        return False


@socket_router.websocket("/events")
async def events(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    if origin and origin not in ORIGINS:
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        if not await _authenticated(websocket):
            await websocket.close(code=1008)
            return
    except WebSocketDisconnect:
        return
    queue = asyncio.Queue(maxsize=100)
    subscribers.add(queue)
    try:
        await _forward(websocket, queue)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        subscribers.discard(queue)


async def _forward(websocket, queue):
    # Listen in both directions. A page that closes between two events would
    # otherwise stay subscribed until the next heartbeat and delay shutdown.
    incoming = asyncio.create_task(websocket.receive())
    outgoing = asyncio.create_task(queue.get())
    try:
        await websocket.send_json({"type": "connected"})
        while True:
            ready, _ = await asyncio.wait(
                (incoming, outgoing), timeout=HEARTBEAT_SECONDS, return_when=asyncio.FIRST_COMPLETED
            )
            if incoming in ready:
                if incoming.result()["type"] == "websocket.disconnect":
                    return
                incoming = asyncio.create_task(websocket.receive())
            if outgoing in ready:
                event = outgoing.result()
                outgoing = asyncio.create_task(queue.get())
            elif ready:
                continue
            else:
                event = {"type": "heartbeat"}
            await websocket.send_json(event)
            if event.get("type") == "shutdown":
                await websocket.close(code=1001)
                return
    finally:
        incoming.cancel()
        outgoing.cancel()
        await asyncio.gather(incoming, outgoing, return_exceptions=True)
