"""Overlapping byte matches in the project's read-only file. ``??`` stands for any byte."""

import mmap
import re
from pathlib import Path

from vera.editing import pattern


def parse_bytes(query):
    raw = query.strip().lower().removeprefix("0x")
    if not re.fullmatch(r"(?:[0-9a-f]{2}\s*)+", raw):
        raise ValueError("Use complete hexadecimal bytes, for example 7f 45 4c 46")
    return bytes.fromhex(raw)


def _row(offset, length, context):
    return {
        "address": None,
        "offset": hex(offset),
        "length": length,
        "text": context.hex(" "),
        "symbol": "".join(chr(b) if 32 <= b < 127 else "·" for b in context),
        "function_name": None,
        "function_address": None,
    }


def search_pattern(path, parts, query, start, limit):
    origin = int(start or "0", 16)
    if origin > Path(path).stat().st_size:
        raise ValueError("Search offset is outside this file")
    hits, cursor, size = pattern.search(path, parts, origin, limit)
    return {
        "items": [_row(offset, len(parts), context) for offset, context in hits],
        "scanned": (size if cursor is None else cursor) - origin,
        "next": None if cursor is None else hex(cursor),
        "kind": "bytes",
        "query": query.strip().lower(),
    }


def search_bytes(path, query, start=None, limit=80):
    parts = pattern.parse(query)
    if parts:
        return search_pattern(path, parts, query, start, limit)
    needle = parse_bytes(query)
    cursor = origin = int(start or "0", 16)
    rows = []
    with Path(path).open("rb") as stream:
        size = stream.seek(0, 2)
        if cursor > size:
            raise ValueError("Search offset is outside this file")
        if cursor + len(needle) <= size:
            with mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
                while len(rows) < limit:
                    pos = data.find(needle, cursor)
                    if pos < 0:
                        cursor = size
                        break
                    context = data[pos : pos + max(16, len(needle))]
                    rows.append(_row(pos, len(needle), context))
                    cursor = pos + 1
    more = cursor + len(needle) <= size
    return {
        "items": rows,
        "scanned": (cursor if more else size) - origin,
        "next": hex(cursor) if more else None,
        "kind": "bytes",
        "query": needle.hex(" "),
    }
