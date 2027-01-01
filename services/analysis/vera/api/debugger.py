"""Debugging sessions. Running a program is always a separate, explicit choice of the user."""

from fastapi import APIRouter, HTTPException

from vera import runtime
from vera.api.guard import private
from vera.models import BreakpointRequest, DebugAction, DebugCreate, TraceRequest

router = APIRouter(prefix="/api/debug/sessions", dependencies=private)


@router.get("")
async def list_sessions():
    return [s.info() for s in runtime.debugger.sessions.values() if s.state != "closed"]


@router.post("")
async def create_session(request: DebugCreate):
    if not request.consent:
        raise HTTPException(422, "Choose the local execution environment and acknowledge dynamic analysis")
    return await runtime.debugger.create(request.binary_id)


@router.get("/{session_id}")
async def snapshot(session_id: str):
    return await runtime.debugger.get(session_id).snapshot()


@router.post("/{session_id}/action")
async def act(session_id: str, request: DebugAction):
    if request.action in {"launch", "attach"} and not request.consent:
        raise HTTPException(422, "Explicit execution/attach consent is required")
    return await runtime.debugger.get(session_id).action(request.action, request.arguments, request.pid)


@router.post("/{session_id}/breakpoints")
async def add_breakpoint(session_id: str, request: BreakpointRequest):
    session = runtime.debugger.get(session_id)
    return await session.breakpoint(request.location, request.condition, request.hardware)


@router.post("/{session_id}/breakpoints/{number}/remove")
async def remove_breakpoint(session_id: str, number: int):
    if number < 1:
        raise ValueError("Invalid breakpoint number")
    return await runtime.debugger.get(session_id).command(f"-break-delete {number}")


@router.get("/{session_id}/memory")
async def read_memory(session_id: str, address: str, length: int = 256):
    return await runtime.debugger.get(session_id).memory(address, length)


@router.get("/{session_id}/events")
def list_events(session_id: str, after: int = 0, limit: int = 200):
    return runtime.store.debug_events(session_id, after, limit)


@router.post("/{session_id}/trace")
async def trace(session_id: str, request: TraceRequest):
    return await runtime.debugger.get(session_id).trace_steps(request.steps)


@router.post("/{session_id}/close")
async def close_session(session_id: str):
    await runtime.debugger.get(session_id).close()
    return {"closed": True}
