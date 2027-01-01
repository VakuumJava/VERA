"""The assembly pad, REIT and programs the user runs in Solver."""

import asyncio

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

from vera import runtime
from vera.api.connection import while_connected
from vera.api.guard import private
from vera.engines.compute import compute
from vera.models import AssemblyRequest, ReitRequest, SolverLanguage, SolverRequest
from vera.reit.origin import prepare_origin

router = APIRouter(prefix="/api", dependencies=private)
NO_STORE = {"Cache-Control": "no-store"}


@router.post("/assembly")
async def translate_assembly(request: AssemblyRequest, connection: Request):
    work = runtime.pool.calculations.request("assembly", request.model_dump())
    return await while_connected(work, connection)


@router.post("/reit")
async def reit(request: ReitRequest, connection: Request):
    result = await while_connected(invert(request), connection)
    return await asyncio.to_thread(JSONResponse, result, headers=NO_STORE)


async def invert(request):
    plan = await runtime.pool.calculations.request("reit", request.model_dump(exclude={"origin"}))
    if not request.origin or "permutation" not in plan or request.target is not None:
        return plan
    try:
        meta = await asyncio.to_thread(prepare_origin, runtime.store, request.origin)
        return await compute(
            "reit_data",
            {"plan": plan, "meta": meta, "source": request.source, "start_line": request.start_line},
        )
    except ValueError as error:
        plan["permutation"]["lookup_error"] = str(error)
    except (KeyError, RuntimeError, OSError, TimeoutError):
        plan["permutation"]["lookup_error"] = "File bytes unavailable. Provide the array manually."
    return plan


@router.get("/solver/runtimes")
async def list_runtimes(connection: Request, refresh: bool = False, language: SolverLanguage | None = None):
    return await while_connected(runtime.solver.catalog(refresh, language), connection)


@router.post("/solver/run")
async def run_program(request: SolverRequest):
    job = runtime.solver.start(request)
    if job is None:
        raise HTTPException(409, "A run with this id already exists or both execution slots are busy.")
    return StreamingResponse(job.stream(), media_type="application/x-ndjson", headers=NO_STORE)


@router.post("/solver/{job_id}/stop")
async def stop_program(job_id: str):
    return {"stopped": runtime.solver.stop(job_id)}
