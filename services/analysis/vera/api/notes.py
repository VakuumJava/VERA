"""What the reader adds: notes, colours, names, types and the report made from them."""

import asyncio

from fastapi import APIRouter
from fastapi.responses import Response

from vera import listings, runtime
from vera.api.guard import private
from vera.api.patches import file_reader
from vera.editing import patches, report
from vera.listings import valid_address
from vera.models import Annotation, UserTypes, VariableName
from vera.store.portable import check_variable_key

router = APIRouter(prefix="/api/binaries/{binary_id}", dependencies=private)
MAX_NAMES = 20_000


@router.get("/annotations")
def get_annotations(binary_id: str):
    runtime.store.digest(binary_id)
    return runtime.store.annotations(binary_id)


@router.put("/annotations")
def annotate(binary_id: str, request: Annotation):
    request.address = valid_address(request.address)
    return runtime.store.annotate(binary_id, request)


@router.get("/names")
def get_variable_names(binary_id: str):
    runtime.store.digest(binary_id)
    return runtime.store.work(binary_id, "names", {})


@router.put("/names")
def name_variable(binary_id: str, request: VariableName):
    check_variable_key(request.key)

    def change(names):
        names = {k: v for k, v in names.items() if k != request.key}
        if request.name:
            names[request.key] = request.name
        if len(names) > MAX_NAMES:
            raise ValueError(f"A file can hold up to {MAX_NAMES} variable names")
        return names

    return runtime.store.update_work(binary_id, "names", change, {}) or {}


@router.get("/types")
def get_types(binary_id: str):
    runtime.store.digest(binary_id)
    return UserTypes.model_validate(runtime.store.work(binary_id, "types", {})).model_dump()


@router.put("/types")
async def set_types(binary_id: str, request: UserTypes):
    """IDA reads every type before it is saved. A rejected set changes nothing."""
    await asyncio.to_thread(runtime.store.digest, binary_id, require_finished=True)
    types = request.model_dump()
    types["functions"] = {valid_address(a): t for a, t in types["functions"].items()}
    types["variables"] = {valid_address(a): v for a, v in types["variables"].items() if v}
    empty = not (types["declarations"].strip() or types["functions"] or types["variables"])
    notes = []
    if not empty:
        # Checking a variable costs a decompilation, so unchanged ones are skipped.
        saved = await asyncio.to_thread(runtime.store.work, binary_id, "types", {})
        old = saved.get("variables", {})
        changed = {a: v for a, v in types["variables"].items() if old.get(a) != v}
        checked = await runtime.pool.request(binary_id, "check_types", types={**types, "variables": changed})
        types["variables"].update(checked["types"]["variables"])
        notes = checked["notes"]
    await asyncio.to_thread(runtime.store.update_work, binary_id, "types", lambda _: None if empty else types)
    return {"types": types, "notes": notes}


@router.get("/report")
def export_report(binary_id: str, format: str = "markdown"):
    if format not in {"markdown", "ida"}:
        raise ValueError("Choose the markdown or ida format")
    _, metadata, summary = listings.finished_analysis(binary_id)
    notes = report.collect(
        runtime.store.binary(binary_id),
        metadata,
        summary,
        runtime.store.annotations(binary_id),
        patches.decode_runs(runtime.store.work(binary_id, "patches", [])),
        runtime.store.work(binary_id, "types", {}),
        runtime.store.work(binary_id, "names", {}),
        file_reader(binary_id),
    )
    if format == "ida":
        return Response(report.ida_script(notes), media_type="text/x-python; charset=utf-8")
    return Response(report.markdown(notes), media_type="text/markdown; charset=utf-8")
