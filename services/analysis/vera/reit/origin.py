"""Bind an indexed comparison to initial, file-backed bytes in one local artifact."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from vera.config import FUNCTION_SCHEMA_VERSION, MAX_UPLOAD
from vera.reit.arrays import apply_bytes


def prepare_origin(store, origin):
    """Resolve opaque client IDs here. No file path comes from a request."""
    binary = store.binary(origin.binary_id)
    digest = binary["sha256"]
    summary = store.cached(digest, "functions") or {}
    meta = binary["metadata"] or {}
    cache = None
    if origin.function_address:
        address = hex(int(origin.function_address, 16))
        cache = str(store.cache_path(digest, f"function:{FUNCTION_SCHEMA_VERSION}:{address}"))
    return {
        "path": str(store.path(origin.binary_id)),
        "sha256": digest,
        "name": binary["name"],
        "detail": cache,
        "base": summary.get("imagebase") or meta.get("imagebase"),
        "imagebase": meta.get("imagebase"),
        "sections": meta.get("sections", []),
        "start_column": origin.start_column,
    }


def _raw_location(detail, source, line, column, plan):
    """Require the exact RAW selection and a complete sequence of byte-sized RAM operands."""
    lines = detail["pseudocode"].split("\n")
    if line > len(lines):
        raise ValueError("The RAW selection is no longer available.")
    suffix = "\n".join(lines[line - 1 :]).encode("utf-16-le")
    start = (column - 1) * 2
    if not suffix.startswith(source.encode("utf-16-le"), start):
        raise ValueError("The selection differs from RAW. Supply the reference bytes explicitly.")

    tokens = {
        (tok["line"], tok["column"]): tok for tok in detail["line_map"] if tok.get("kind") == "variable"
    }
    ops = {op["id"]: op for op in detail["operations"]}
    bases, addresses = set(), []

    def original(row, col):
        return tokens.get((row, col + (column - 1 if row == line else 0)), {})

    for step, j in zip(plan["trace"], plan["permutation"]["order"], strict=True):
        known = original(step["source_line"], step["source_column"])
        dest = original(step["input_line"], step["input_column"])
        op = ops.get(known.get("operation_id"), {})
        if (
            known.get("text") != plan["output_name"]
            or dest.get("text") != plan["input_name"]
            or dest.get("operation_id") != known.get("operation_id")
            or op.get("opcode") not in {"INT_EQUAL", "INT_NOTEQUAL"}
        ):
            raise ValueError("Could not bind each equality to the original RAW tokens.")
        operands = {o["id"]: o for o in op["inputs"] if o["size"] == 1}
        src = operands.get(known.get("value_id"), {})
        dst = operands.get(dest.get("value_id"))
        address = op.get("address")
        match = re.fullmatch(r"\(ram,\s*(0x[0-9a-fA-F]+),\s*1\)", src.get("text", ""))
        if not dst or not match or src.get("space") != "ram" or not address:
            raise ValueError("RAW does not identify one file-backed byte for each comparison.")
        bases.add(int(match[1], 16) - j)
        addresses.append(address)
    if len(bases) != 1:
        raise ValueError("The compared bytes do not share one base address.")
    for step, address in zip(plan["trace"], addresses, strict=True):
        step["address"] = address
    return bases.pop()


def _mapped_range(meta, va, count):
    if meta["base"] is None or meta["imagebase"] is None:
        raise ValueError("Wait for the binary and section index to finish loading.")
    relative = va - int(meta["base"], 16)
    matches = []
    for section in meta["sections"]:
        if not section["mapped"] or section.get("rva") is None:
            continue
        delta = relative - int(section["rva"], 16)
        if 0 <= delta and delta + count <= section["file_size"]:
            matches.append((section["name"], int(section["offset"], 16) + delta))
    if len(matches) != 1:
        raise ValueError("The array is not fully backed by bytes in a single file section.")
    return matches[0]


def _named_location(meta, name, count):
    """Explicit lookup for pasted text. Never guess an object from a nearby string."""
    import lief

    data = Path(meta["path"]).read_bytes()
    if not data.startswith(b"\x7fELF"):
        raise ValueError("Name lookup requires an ELF object symbol. Use RAW or enter bytes.")
    binary = lief.parse(data)
    if binary is None:
        raise ValueError("Could not read the ELF symbol table.")
    symbols = {
        (int(s.value), int(s.size))
        for s in binary.symbols
        if s.name == name
        and s.type == lief.ELF.Symbol.TYPE.OBJECT
        and s.section is not None
        and s.section.type != lief.ELF.Section.TYPE.NOBITS
        and s.section.has(lief.ELF.Section.FLAGS.ALLOC)
    }
    if len(symbols) != 1:
        raise ValueError(f"Expected one file-backed ELF object named {name}. Enter its bytes manually.")
    value, size = symbols.pop()
    if size != count:
        raise ValueError(f"ELF symbol {name} is {size} bytes. The comparison needs exactly {count}.")
    if meta["base"] is None or meta["imagebase"] is None:
        raise ValueError("Wait for the section index to finish loading.")
    return value - int(meta["imagebase"], 16) + int(meta["base"], 16)


def from_artifact(plan, meta, source, start_line):
    """Child process only. Read the original artifact, never a process or a program's files."""
    count = len(plan["permutation"]["order"])
    path = Path(meta["path"])
    if path.stat().st_size > MAX_UPLOAD:
        raise ValueError("File exceeds the import limit.")
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for part in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(part)
        if digest.hexdigest() != meta["sha256"]:
            raise ValueError("File changed since import. Reimport it to use its bytes.")
        if meta["detail"]:
            try:
                detail = json.loads(Path(meta["detail"]).read_text())
            except (OSError, ValueError):
                raise ValueError("Reopen the original function to refresh its RAW tokens.") from None
            if detail["imagebase"] != meta["base"]:
                raise ValueError("The binary and function use different address bases.")
            address = _raw_location(detail, source, start_line, meta["start_column"], plan)
        else:
            address = _named_location(meta, plan["output_name"], count)
        section, offset = _mapped_range(meta, address, count)
        f.seek(offset)
        data = f.read(count)
    plan["permutation"]["origin"] = {
        "kind": "raw" if meta["detail"] else "symbol",
        "binary": meta["name"],
        "section": section,
        "address": hex(address),
        "offset": hex(offset),
    }
    return apply_bytes(plan, data)
