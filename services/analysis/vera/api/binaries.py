"""One imported file: its state, functions, bytes, search, triage and comparison."""

import asyncio

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from vera import listings, runtime
from vera.analysis.binary import normalized_metadata
from vera.analysis.preparation import prepared_report, public_report
from vera.analysis.value_flow import parse_integer
from vera.api.connection import while_connected
from vera.api.guard import private
from vera.api.projects import start_or_conflict
from vera.engines.compute import compute
from vera.listings import valid_address
from vera.models import CompareRequest, ListingSearch

router = APIRouter(prefix="/api/binaries/{binary_id}", dependencies=private)


@router.get("")
def get_binary(binary_id: str):
    binary = runtime.store.binary(binary_id, hide_pending=True)
    if binary["status"] in {"analyzing", "importing"}:
        return JSONResponse(binary)
    summary = runtime.store.cached(binary["sha256"], "functions") or {}
    report = prepared_report(runtime.store, binary["sha256"], summary)
    binary["preparation"] = public_report(report) if report else None
    binary["needs_preparation"] = binary["status"] == "ready" and report is None
    binary["metadata"] = normalized_metadata(binary["metadata"], summary.get("imagebase"))
    return JSONResponse(binary)


@router.post("/analyze")
async def analyze_again(binary_id: str):
    await asyncio.to_thread(runtime.store.digest, binary_id)
    return await start_or_conflict(binary_id)


@router.get("/functions")
def list_functions(binary_id: str):
    digest = runtime.store.digest(binary_id, require_finished=True)
    summary = runtime.store.cached(digest, "functions")
    report = prepared_report(runtime.store, digest, summary, check_files=False)
    failures = report["errors"] if report else {}
    # Without IDA the symbols from the file header are all there is.
    known = summary or runtime.store.binary(binary_id)["metadata"] or {}
    names = listings.reader_names(binary_id)
    types = runtime.store.work(binary_id, "types", {}).get("functions", {})
    return JSONResponse(
        [
            {
                **function,
                "name": names.get(function["address"], function["name"]),
                "original_name": function["name"],
                "signature": types.get(function["address"], function.get("signature")),
                "decompile_error": failures.get(function["address"]),
            }
            for function in known.get("functions", [])
        ]
    )


@router.get("/callgraph")
async def call_graph(binary_id: str):
    digest = await asyncio.to_thread(runtime.store.digest, binary_id, require_finished=True)
    graph = await asyncio.to_thread(runtime.store.cached, digest, "callgraph")
    if graph is None:
        graph = await runtime.pool.request(binary_id, "callgraph")
        await asyncio.to_thread(runtime.store.cache, digest, "callgraph", graph)
    return await asyncio.to_thread(JSONResponse, graph)


@router.post("/search")
async def search(binary_id: str, request: ListingSearch, connection: Request):
    if not request.query.strip():
        raise ValueError("Enter a search term")
    query = request.model_dump()
    if request.kind == "pseudocode":
        return await search_pseudocode(binary_id, query, connection)
    if request.kind == "bytes":
        path = await asyncio.to_thread(runtime.store.path, binary_id)
        return await while_connected(compute("bytes", _in_file(path, query)), connection)
    if request.kind == "references":
        query["query"] = valid_address(request.query)
    elif request.kind == "constant":
        parse_integer(request.query, 64)
    await asyncio.to_thread(runtime.store.digest, binary_id, require_finished=True)
    return await while_connected(runtime.pool.request(binary_id, "search", **query), connection)


def _in_file(path, query):
    return {"path": path, **{k: v for k, v in query.items() if k != "kind"}}


async def search_pseudocode(binary_id, query, connection):
    path, names, failed = await asyncio.to_thread(listings.pseudocode_index, binary_id)
    result = await while_connected(compute("pseudocode", _in_file(path, query)), connection)
    for hit in result["items"]:
        hit["function_name"] = names.get(hit["function_address"])
    return {**result, "failed": failed}


def file_offset(metadata, address):
    """Where a mapped address is stored in the file."""
    for section in metadata.get("sections", []):
        inside = address - int(section["address"], 16)
        if section.get("mapped") and 0 <= inside < section.get("file_size", 0):
            return inside + int(section["offset"], 16)
    raise ValueError("Address is not backed by file bytes in a known section")


@router.get("/hex")
def read_bytes(binary_id: str, offset: int = 0, length: int = 512, address: str | None = None):
    binary = runtime.store.binary(binary_id)
    if address is not None:
        summary = runtime.store.cached(binary["sha256"], "functions") or {}
        metadata = normalized_metadata(binary["metadata"], summary.get("imagebase")) or {}
        offset = file_offset(metadata, int(valid_address(address), 16))
    if not 0 <= offset < binary["size"] or not 1 <= length <= 65536:
        raise ValueError("Invalid HEX range; length must be 1..65536")
    with runtime.store.path(binary_id).open("rb") as file:
        file.seek(offset)
        data = file.read(length)
    return {"offset": offset, "total": binary["size"], "bytes": data.hex(), "readonly": True}


@router.get("/bytemap")
async def byte_map(binary_id: str, connection: Request, start: str = "0x0", end: str | None = None):
    """Entropy cells and byte triplets for a file range. Offsets are hexadecimal strings."""
    path = await asyncio.to_thread(runtime.store.path, binary_id)
    payload = {
        "path": str(path),
        "start": int(valid_address(start), 16),
        "end": int(valid_address(end), 16) if end else None,
    }
    return await while_connected(compute("bytemap", payload), connection)


@router.get("/triage")
async def triage(binary_id: str, connection: Request):
    digest, metadata, summary = await asyncio.to_thread(listings.finished_analysis, binary_id)
    report = await asyncio.to_thread(prepared_report, runtime.store, digest, summary, check_files=False)
    # A retry can add listings, so the prepared count is part of the cache identity.
    key = f"triage:v1:{report['prepared'] if report else 0}"
    value = await asyncio.to_thread(runtime.store.cached, digest, key)
    if value is None:
        payload = {
            "path": str(runtime.store.path(binary_id)),
            "root": str(runtime.store.root),
            "digest": digest,
            "metadata": {k: metadata[k] for k in ("sections", "strings", "imports")},
            "summary": summary if report else None,
        }
        value = await while_connected(compute("triage", payload), connection)
        await asyncio.to_thread(runtime.store.cache, digest, key, value)
    names = listings.reader_names(binary_id)
    for row in value["functions"]:
        row["name"] = names.get(row["address"], row["name"])
    return await asyncio.to_thread(JSONResponse, value)


def _side(binary):
    """What the comparison needs from one file."""
    digest = runtime.store.digest(binary["id"], require_finished=True)
    summary = runtime.store.cached(digest, "functions")
    if not prepared_report(runtime.store, digest, summary, check_files=False):
        raise ValueError(f"{binary['name']} has no finished function listings. Retry its analysis first.")
    return {"digest": digest, "summary": summary}


@router.post("/compare")
async def compare(binary_id: str, request: CompareRequest, connection: Request):
    if request.other_id == binary_id:
        raise ValueError("Choose a different binary to compare")
    left = await asyncio.to_thread(runtime.store.binary, binary_id)
    right = await asyncio.to_thread(runtime.store.binary, request.other_id)
    if left["project_id"] != right["project_id"]:
        raise ValueError("Both binaries must belong to the same project")
    payload = {
        "root": str(runtime.store.root),
        "left": await asyncio.to_thread(_side, left),
        "right": await asyncio.to_thread(_side, right),
    }
    result = await while_connected(compute("compare", payload), connection)
    for key, binary in (("left", left), ("right", right)):
        names = listings.reader_names(binary["id"])
        for row in result["rows"]:
            if row[key]:
                row[key]["name"] = names.get(row[key]["address"], row[key]["name"])
    return await asyncio.to_thread(JSONResponse, result)
