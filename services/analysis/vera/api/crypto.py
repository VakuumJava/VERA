"""Reversible byte pipelines and their saved drafts."""

from fastapi import APIRouter, HTTPException, Request

from vera import listings, runtime
from vera.api.connection import while_connected
from vera.api.functions import recovered_buffers
from vera.api.guard import private
from vera.engines.compute import compute
from vera.models import PipelineDraftUpdate, PipelineRequest, SavedPipeline
from vera.store.pipelines import PipelineConflict, load_draft, save_draft

router = APIRouter(prefix="/api", dependencies=private)


@router.post("/crypto/run")
async def run_pipeline(request: PipelineRequest, connection: Request):
    return await while_connected(compute("pipeline", request.model_dump()), connection)


@router.get("/projects/{project_id}/pipeline-draft")
def get_draft(project_id: str):
    return load_draft(runtime.store, project_id)


@router.put("/projects/{project_id}/pipeline-draft")
def put_draft(project_id: str, request: PipelineDraftUpdate):
    try:
        return save_draft(runtime.store, project_id, request.pipeline, request.expected_revision)
    except PipelineConflict as exc:
        raise HTTPException(409, str(exc)) from exc


async def recover_again(binary_id, detail, origin):
    """The mapping the recipe came from, calculated anew from the binary."""
    if origin.kind == "scalar":
        return await compute("recover", detail)
    result = await recovered_buffers(binary_id, detail)
    for candidate in result["candidates"]:
        if candidate["id"] == origin.operation_id:
            return candidate
    raise ValueError("The recorded STORE no longer has a supported reversible mapping")


@router.post("/projects/{project_id}/pipeline-source")
async def check_source(project_id: str, request: SavedPipeline, connection: Request):
    """Compare a saved recipe with what its binary still says."""
    origin = request.origin
    if origin is None:
        raise ValueError("This pipeline has no recorded binary source")
    binaries = runtime.store.project(project_id)["binaries"]
    binary = next((b for b in binaries if b["sha256"] == origin.binary_sha256), None)
    if binary is None:
        raise ValueError(
            "The source binary is not present in this project; import the matching SHA-256 first"
        )

    async def analyze():
        detail = await listings.function_detail(binary["id"], origin.function_address)
        recovered = await recover_again(binary["id"], detail, origin)
        same = recovered["operations"] == [op.model_dump() for op in request.operations]
        return {
            "status": "matched" if same else "changed",
            "binary_id": binary["id"],
            "function_address": detail["address"],
            "function_name": detail["name"],
            "operation_id": origin.operation_id,
            "mapping_verification": recovered["mapping_verification"] if same else None,
            "evidence": recovered["evidence"],
            "explanation": "The current recipe matches the mapping recomputed from this binary."
            if same
            else "The current recipe differs from the recovered operations. Binary equivalence is "
            "unverified; pipeline inversion can still be checked independently.",
        }

    return await while_connected(analyze(), connection)
