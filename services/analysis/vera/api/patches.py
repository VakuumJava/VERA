"""Changed bytes and code. The imported file is never written."""

import asyncio
import hashlib
from urllib.parse import quote

from fastapi import APIRouter, Request
from fastapi.responses import Response

from vera import listings, runtime
from vera.analysis.binary import normalized_metadata
from vera.api.connection import while_connected
from vera.api.guard import private
from vera.api.projects import start_or_conflict
from vera.editing import patches
from vera.engines.compute import compute
from vera.listings import valid_address
from vera.models import CodeRequest, PatchRequest, PatternRequest

router = APIRouter(prefix="/api/binaries/{binary_id}", dependencies=private)


def saved_runs(binary_id):
    return runtime.store.work(binary_id, "patches", [])


def image(binary_id):
    """Where the file is, how it is mapped and which bytes the reader changed."""
    binary = runtime.store.binary(binary_id)
    summary = runtime.store.cached(binary["sha256"], "functions") or {}
    metadata = normalized_metadata(binary["metadata"], summary.get("imagebase"))
    if metadata is None:
        raise ValueError("No metadata is available for this file yet")
    return {
        "path": str(runtime.store.path(binary_id)),
        "sections": metadata["sections"],
        "runs": saved_runs(binary_id),
        "architecture": metadata["architecture"],
    }


def file_reader(binary_id):
    path = runtime.store.path(binary_id)

    def read(offset, length):
        with path.open("rb") as file:
            file.seek(offset)
            return file.read(length)

    return read


def described(binary_id, runs):
    return patches.describe(patches.decode_runs(runs), image(binary_id)["sections"], file_reader(binary_id))


@router.get("/patches")
def get_patches(binary_id: str):
    return {"items": described(binary_id, saved_runs(binary_id))}


@router.post("/patches")
def add_patches(binary_id: str, request: PatchRequest):
    size, read = runtime.store.binary(binary_id)["size"], file_reader(binary_id)
    edits = [(int(e.offset, 16), bytes.fromhex(e.bytes)) for e in request.edits]
    previous = []

    def change(saved):
        runs, undo = patches.edit(patches.decode_runs(saved), edits, size, read)
        previous.extend(undo)
        return patches.encode_runs(runs)

    runs = runtime.store.update_work(binary_id, "patches", change, [])
    return {
        "items": described(binary_id, runs),
        "previous": [{"offset": hex(offset), "bytes": value.hex()} for offset, value in previous],
    }


def patched_file(binary_id):
    runs = patches.decode_runs(saved_runs(binary_id))
    if not runs:
        raise ValueError("There are no patches to export")
    return patches.apply_to_file(runtime.store.path(binary_id), runs)


def patched_name(name):
    stem, dot, extension = name.rpartition(".")
    return f"{stem}.patched.{extension}" if stem and dot else f"{name}.patched"


@router.get("/patched")
def download_patched(binary_id: str):
    name = quote(patched_name(runtime.store.binary(binary_id)["name"]))
    return Response(
        patched_file(binary_id),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{name}"},
    )


@router.post("/patched/import")
async def analyze_patched(binary_id: str):
    """Analyze the patched copy as a separate file of the same project."""
    source = await asyncio.to_thread(runtime.store.binary, binary_id)
    data = await asyncio.to_thread(patched_file, binary_id)
    digest = hashlib.sha256(data).hexdigest()
    siblings = await asyncio.to_thread(runtime.store.binaries, source["project_id"], True)
    known = next((b for b in siblings if b["sha256"] == digest), None)
    if known:
        return {"binary": known, "job": None}
    binary = await asyncio.to_thread(
        runtime.store.import_binary, source["project_id"], patched_name(source["name"]), data
    )
    return {"binary": binary, "job": await start_or_conflict(binary["id"])}


@router.post("/code")
async def machine_code(binary_id: str, request: CodeRequest, connection: Request):
    """Ready-made edits for one instruction, or the bytes of a typed one. Nothing is saved."""
    address = int(valid_address(request.address), 16)
    payload = {**await asyncio.to_thread(image, binary_id), "address": address}
    if request.text is not None:
        return await while_connected(compute("assemble", {**payload, "text": request.text}), connection)
    digest = await asyncio.to_thread(runtime.store.digest, binary_id)
    summary = await asyncio.to_thread(runtime.store.cached, digest, "functions") or {"functions": []}
    entry = any(f["address"] == hex(address) and not f["external"] for f in summary["functions"])
    return await while_connected(compute("code_options", {**payload, "entry": entry}), connection)


@router.get("/functions/{address}/patched")
async def patched_listing(binary_id: str, address: str, connection: Request):
    payload = await asyncio.to_thread(image, binary_id)
    if not payload["runs"]:
        return {"groups": []}
    detail = await listings.function_detail(binary_id, address)
    rows = [(i["address"], i["bytes"]) for i in detail["instructions"]]
    return await while_connected(compute("edited_listing", {**payload, "instructions": rows}), connection)


@router.post("/pattern")
async def byte_signature(binary_id: str, request: PatternRequest, connection: Request):
    payload = {
        **await asyncio.to_thread(image, binary_id),
        "address": int(valid_address(request.address), 16),
        "length": request.length,
    }
    return await while_connected(compute("pattern", payload), connection)
