"""Function listings as the reader sees them: IDA's result, the project's types and notes."""

import asyncio
import hashlib
import json
import re

from vera import runtime
from vera.analysis.binary import normalized_metadata
from vera.analysis.preparation import REPORT_KEY, detail_key, listing_path, prepared_report


def valid_address(address):
    if not re.fullmatch(r"0x[0-9a-fA-F]{1,16}", address):
        raise ValueError("Address must be a hexadecimal string, up to 64 bits")
    return hex(int(address, 16))


def reader_names(binary_id):
    """Names the reader gave to addresses. IDA's own names are never rewritten."""
    return {a["address"]: a["name"] for a in runtime.store.annotations(binary_id) if a["name"]}


async def function_detail(binary_id, address):
    address = valid_address(address)
    digest = await asyncio.to_thread(runtime.store.digest, binary_id, require_finished=True)
    detail = await original_detail(binary_id, digest, address)
    detail = await with_types(binary_id, digest, detail)
    # Notes belong to one project, so they never enter the shared cache.
    notes = await asyncio.to_thread(runtime.store.annotations, binary_id)
    return {**detail, "annotation": next((n for n in notes if n["address"] == detail["address"]), None)}


async def original_detail(binary_id, digest, address):
    key = detail_key(address)
    detail = await asyncio.to_thread(runtime.store.cached, digest, key)
    if detail is not None:
        return detail
    report = await asyncio.to_thread(runtime.store.cached, digest, REPORT_KEY)
    if reason := (report or {}).get("errors", {}).get(address):
        raise ValueError(f"Could not decompile {address}. {reason} Retry analysis in Overview.")
    detail = await runtime.pool.request(binary_id, "detail", address=address)
    await asyncio.to_thread(runtime.store.cache, digest, key, detail)
    return detail


def relevant_types(types, detail):
    """The part of a project's types that can change this listing: its own and its callees'."""
    own = detail["address"]
    near = {o["callee"]["address"] for o in detail["operations"] if o.get("callee")} | {own}
    functions = {a: t for a, t in types.get("functions", {}).items() if a in near}
    variables = {a: v for a, v in types.get("variables", {}).items() if a == own}
    if not functions and not variables:
        return None
    return {
        "declarations": types.get("declarations", ""),
        "functions": functions,
        "variables": variables,
    }


async def with_types(binary_id, digest, detail):
    saved = await asyncio.to_thread(runtime.store.work, binary_id, "types", {})
    types = relevant_types(saved, detail)
    if not types:
        return detail
    # The types are part of the key, so a typed listing never replaces the original.
    identity = hashlib.sha256(json.dumps(types, sort_keys=True).encode()).hexdigest()
    key = f"{detail_key(detail['address'])}:typed:{identity}"
    typed = await asyncio.to_thread(runtime.store.cached, digest, key)
    if typed is None:
        try:
            typed = await runtime.pool.request(binary_id, "detail", address=detail["address"], types=types)
        except (RuntimeError, ValueError, TimeoutError) as exc:
            # The original listing is still correct. Say why the types are missing.
            return {**detail, "warnings": [f"Your types are not applied here. {exc}", *detail["warnings"]]}
        await asyncio.to_thread(runtime.store.cache, digest, key, typed)
    return typed


def pseudocode_index(binary_id):
    """The searchable file with all C of a binary, current names and the number of failures."""
    digest = runtime.store.digest(binary_id, require_finished=True)
    summary = runtime.store.cached(digest, "functions")
    report = prepared_report(runtime.store, digest, summary, check_files=False)
    if not report:
        raise ValueError("Reopen this file to prepare the pseudocode index before searching.")
    names = {f["address"]: f["name"] for f in summary["functions"]} | reader_names(binary_id)
    return listing_path(runtime.store, digest), names, report["failed"]


def finished_analysis(binary_id):
    """Digest, metadata in the analysis address space and the function index of a binary."""
    digest = runtime.store.digest(binary_id, require_finished=True)
    binary = runtime.store.binary(binary_id)
    if binary["metadata"] is None:
        raise ValueError("No metadata is available for this file yet")
    summary = runtime.store.cached(digest, "functions")
    return digest, normalized_metadata(binary["metadata"], (summary or {}).get("imagebase")), summary
