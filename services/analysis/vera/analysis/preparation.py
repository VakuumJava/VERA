"""Prepare complete IDA listings in one worker and publish a searchable snapshot."""

import json
import os
import re
import time
from pathlib import Path

from vera.config import FUNCTION_SCHEMA_VERSION

REPORT_KEY = f"prepared:v1:{FUNCTION_SCHEMA_VERSION}"


def detail_key(address):
    return f"function:{FUNCTION_SCHEMA_VERSION}:{address}"


def listing_path(cache, digest):
    return cache.cache_path(digest, REPORT_KEY).with_suffix(".jsonl")


def pending_path(cache, digest):
    return listing_path(cache, digest).with_suffix(".jsonl.part")


def _stamp(path):
    info = path.stat()
    return [info.st_size, info.st_mtime_ns]


def internal_functions(summary):
    return {f["address"]: f for f in summary["functions"] if not f["external"]}


def prepared_report(cache, digest, summary, *, check_files=True):
    """A warm import should require neither parsing all IR nor starting IDA."""
    if not summary:
        return None
    report = cache.cached(digest, REPORT_KEY)
    if not isinstance(report, dict):
        return None
    try:
        functions = internal_functions(summary)
        files, errors = report["files"], report["errors"]
        if (
            report["imagebase"] != summary["imagebase"]
            or report["total"] != len(functions)
            or report["external"] != sum(f["external"] for f in summary["functions"])
            or not isinstance(report["lines"], int)
            or report["lines"] < len(files)
            or report["prepared"] != len(files)
            or report["failed"] != len(errors)
            or len(files) + len(errors) != len(functions)
            or (files.keys() | errors.keys()) != functions.keys()
            or _stamp(listing_path(cache, digest)) != report["listing"]
        ):
            return None
        if check_files:
            for address, stamp in files.items():
                if _stamp(cache.cache_path(digest, detail_key(address))) != stamp:
                    return None
    except (FileNotFoundError, KeyError, TypeError, AttributeError):
        return None
    return report


def public_report(report):
    return {k: report[k] for k in ("total", "prepared", "failed", "external", "lines")}


def _valid_detail(value, address, imagebase):
    return (
        isinstance(value, dict)
        and value.get("address") == address
        and value.get("imagebase") == imagebase
        and isinstance(value.get("pseudocode"), str)
        and bool(value["pseudocode"].strip())
        and all(isinstance(value.get(key), list) for key in ("instructions", "operations", "line_map"))
        and isinstance(value.get("cfg"), dict)
    )


def prepare_functions(cache, digest, summary, decompile, progress, skip=None):
    """Child process only. Checkpoint each entry, publish search data only after the last entry.

    ``skip`` maps entries that stopped an earlier worker to the reason. They are reported
    as failed, so one endless decompilation cannot hide the rest of the program.
    """
    functions = internal_functions(summary)
    files, errors = {}, {}
    target = listing_path(cache, digest)
    target.parent.mkdir(parents=True, exist_ok=True)
    # One worker owns the IDA database for this digest. A retry truncates any
    # unpublished listing left by a cancelled worker, retaining finished IR.
    temporary = pending_path(cache, digest)
    reused = lines = 0
    last_update = 0.0
    try:
        with temporary.open("wb") as out:
            for i, (address, function) in enumerate(functions.items()):
                now = time.monotonic()
                if not i or now - last_update >= 0.25:
                    progress(i, len(functions), reused, len(errors), function["name"][:120])
                    last_update = now
                key = detail_key(address)
                value = cache.cached(digest, key)
                if _valid_detail(value, address, summary["imagebase"]):
                    reused += 1
                elif skip and address in skip:
                    cache.cache_path(digest, key).unlink(missing_ok=True)
                    errors[address] = skip[address]
                    continue
                else:
                    try:
                        value = decompile(address)
                        if not _valid_detail(value, address, summary["imagebase"]):
                            raise ValueError("IDA returned no complete listing for this entry.")
                    except Exception as exc:
                        # A single failed decompilation must not hide other functions.
                        # Do not serve a stale, structurally invalid detail on click.
                        cache.cache_path(digest, key).unlink(missing_ok=True)
                        errors[address] = str(exc)[:512] or type(exc).__name__
                        continue
                    cache.cache(digest, key, value)
                files[address] = _stamp(cache.cache_path(digest, key))
                for line, text in enumerate(value["pseudocode"].split("\n"), 1):
                    if text.strip():
                        out.write(json.dumps([address, line, text], separators=(",", ":")).encode() + b"\n")
                        lines += 1
                del value
        progress(len(functions), len(functions), reused, len(errors), "")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    report = {
        "imagebase": summary["imagebase"],
        "total": len(functions),
        "prepared": len(files),
        "external": sum(f["external"] for f in summary["functions"]),
        "failed": len(errors),
        "lines": lines,
        "errors": errors,
        "files": files,
        "listing": _stamp(target),
    }
    cache.cache(digest, REPORT_KEY, report)
    return {**public_report(report), "reused": reused}


def search_pseudocode(path, query, start=None, limit=80):
    """Case-insensitive literal search. Cursors are byte offsets in the local index, never addresses."""
    needle = re.compile(re.escape(query), re.IGNORECASE)
    hits = []
    scanned = 0
    cursor = None
    offset = int(start, 16) if start else 0
    deadline = time.monotonic() + 8
    with Path(path).open("rb") as stream:
        size = os.fstat(stream.fileno()).st_size
        if offset:
            if offset > size:
                raise ValueError("Search position is outside the pseudocode index.")
            stream.seek(offset - 1)
            if stream.read(1) != b"\n":
                raise ValueError("Search position is not a line boundary.")
        while stream.tell() < size:
            if len(hits) >= limit or scanned >= 100000 or time.monotonic() > deadline:
                cursor = hex(stream.tell())
                break
            address, line, text = json.loads(stream.readline())
            scanned += 1
            match = needle.search(text)
            if not match:
                continue
            # Monaco columns are UTF-16 code units. A C line has no implied instruction address.
            column = 1 + len(text[: match.start()].encode("utf-16-le")) // 2
            hits.append(
                {
                    "function_address": address,
                    "line": line,
                    "column": column,
                    "end_column": column + len(match[0].encode("utf-16-le")) // 2,
                    "address": None,
                    "text": text[max(0, match.start() - 48) : match.end() + 100].strip(),
                    "symbol": "",
                }
            )
    return {"items": hits, "scanned": scanned, "next": cursor, "query": query}
