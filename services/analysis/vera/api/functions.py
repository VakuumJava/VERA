"""One function: its listing and everything calculated from it."""

import asyncio

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from vera import listings, runtime
from vera.analysis.interprocedural import collect_callees
from vera.api.connection import while_connected
from vera.api.guard import private
from vera.engines.compute import compute
from vera.models import EmulationRequest, SliceRequest, SymbolicRequest, ValueRequest

router = APIRouter(prefix="/api/binaries/{binary_id}/functions/{address}", dependencies=private)


async def with_callees(binary_id, detail, depth, functions):
    """Listings of the functions this one calls, within the given limits."""
    return await collect_callees(
        detail, lambda address: listings.function_detail(binary_id, address), depth, functions
    )


async def recovered_buffers(binary_id, detail):
    callees = await with_callees(binary_id, detail, 1, 8)
    return await compute("recover_buffer", {"detail": detail, **callees})


@router.get("")
async def get_function(binary_id: str, address: str):
    detail = await listings.function_detail(binary_id, address)
    return await asyncio.to_thread(JSONResponse, detail)


@router.get("/intelligence")
async def deobfuscate(binary_id: str, address: str):
    return await compute("intelligence", await listings.function_detail(binary_id, address))


@router.post("/value")
async def calculate_value(binary_id: str, address: str, request: ValueRequest, connection: Request):
    async def calculate():
        detail = await listings.function_detail(binary_id, address)
        # The page names a value. Its code, width and inputs come from the
        # local analysis, never from an expression in the request.
        return await runtime.pool.calculations.request(
            "value",
            {
                "operations": detail["operations"],
                "parameters": detail["parameters"],
                "request": request.model_dump(),
            },
        )

    return await while_connected(calculate(), connection)


@router.post("/slice")
async def slice_dependencies(binary_id: str, address: str, request: SliceRequest, connection: Request):
    async def analyze():
        detail = await listings.function_detail(binary_id, address)
        target = {"target": request.operation_id, "direction": request.direction}
        if request.scope == "function":
            return await compute("slice", {"detail": detail, **target})
        if request.operation_id not in {o["id"] for o in detail["operations"]}:
            raise ValueError("Select an existing High P-code operation")
        callees = await with_callees(binary_id, detail, request.max_depth, request.max_functions)
        return await compute(
            "slice_callees",
            {**callees, **target, "root_address": detail["address"], "max_depth": request.max_depth},
        )

    return await while_connected(analyze(), connection)


@router.post("/emulate")
async def emulate(binary_id: str, address: str, request: EmulationRequest):
    detail = await listings.function_detail(binary_id, address)
    return await compute("emulate", {"detail": detail, "request": request.model_dump()})


@router.post("/symbolic")
async def solve_symbolically(binary_id: str, address: str, request: SymbolicRequest):
    if request.target >= (1 << request.width):
        raise ValueError("Target exceeds the selected bit width")
    detail = await listings.function_detail(binary_id, address)
    path = str(await asyncio.to_thread(runtime.store.path, binary_id))
    return await compute("symbolic", {"detail": detail, "request": request.model_dump(), "path": path})


@router.post("/recover")
async def recover_scalar(binary_id: str, address: str):
    return await compute("recover", await listings.function_detail(binary_id, address))


@router.post("/recover-buffer")
async def recover_buffer(binary_id: str, address: str, connection: Request):
    async def analyze():
        return await recovered_buffers(binary_id, await listings.function_detail(binary_id, address))

    return await while_connected(analyze(), connection)
