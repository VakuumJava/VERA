"""Real file inspection. This module never executes the inspected file."""

import copy
import math
import re
from collections import Counter
from pathlib import Path

MACH_O = {b"\xfe\xed\xfa\xce", b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xcf", b"\xcf\xfa\xed\xfe"}


def is_executable(data) -> bool:
    """ELF, PE or a thin Mach-O, judged by the first bytes only."""
    return data.startswith((b"\x7fELF", b"MZ")) or bytes(data[:4]) in MACH_O


def entropy(data: bytes) -> float:
    if not data:
        return 0.0
    return round(-sum((n / len(data)) * math.log2(n / len(data)) for n in Counter(data).values()), 4)


def strings(data: bytes, limit=20000):
    result = []
    for encoding, pattern in (
        ("ASCII", rb"[\x20-\x7e]{4,}"),
        ("UTF-16LE", rb"(?<![\x20-\x7e])(?:[\x20-\x7e]\x00){4,}"),
    ):
        for match in re.finditer(pattern, data):
            result.append(
                {
                    "offset": hex(match.start()),
                    "encoding": encoding,
                    "value": match.group().decode("ascii" if encoding == "ASCII" else "utf-16le")[:4096],
                }
            )
            if len(result) >= limit:
                return result
    return sorted(result, key=lambda s: int(s["offset"], 16))


def inspect_binary(path: str):
    # Only the isolated metadata worker needs the native parser. Reading a
    # project's cached metadata must not load LIEF in the API process.
    import lief

    # LIEF cannot open a path with Cyrillic or other non-Latin letters on Windows, so it gets bytes.
    data = Path(path).read_bytes()
    binary = lief.parse(data)
    if binary is None:
        raise ValueError("Unsupported or malformed executable. Choose a PE, ELF or Mach-O file.")
    fmt = str(binary.format).split(".")[-1]
    header = binary.abstract.header
    sections = []
    for section in binary.sections:
        offset, size = int(section.offset), int(section.size)
        file_size = min(len(section.content), max(0, len(data) - offset))
        if fmt == "ELF" and section.type == lief.ELF.Section.TYPE.NOBITS:
            file_size = 0
        content = data[offset : offset + file_size]
        va = int(section.virtual_address) + (int(binary.imagebase) if fmt == "PE" else 0)
        mapped = section.has(lief.ELF.Section.FLAGS.ALLOC) if fmt == "ELF" else bool(section.virtual_address)
        flags = str(getattr(section, "flags_list", getattr(section, "characteristics_lists", "")))
        sections.append(
            {
                "name": section.name,
                "address": hex(va),
                "rva": hex(va - int(binary.imagebase)) if mapped else None,
                "offset": hex(offset),
                "size": size,
                "file_size": file_size,
                "mapped": mapped,
                "entropy": entropy(content),
                "flags": flags,
                "unusual": bool(size and entropy(content) > 7.5),
            }
        )
    funcs = [
        {
            "name": f.name or f"sub_{f.address:x}",
            "address": hex(int(f.address)),
            "size": int(f.size),
            "external": False,
            "source": "LIEF",
        }
        for f in binary.functions
    ]
    imports = [{"name": f.name, "address": hex(int(f.address))} for f in binary.imported_functions]
    exports = [{"name": f.name, "address": hex(int(f.address))} for f in binary.exported_functions]
    protections: dict[str, object] = {"PIE": bool(binary.is_pie), "NX": bool(binary.has_nx)}
    names = [s.name for s in binary.sections]
    if fmt == "ELF":
        segments = [str(s.type).split(".")[-1] for s in binary.segments]
        tags = [str(x.tag).split(".")[-1] for x in binary.dynamic_entries]
        now = "BIND_NOW" in tags or any(
            "BIND_NOW" in str(x) or "NOW" in str(x) for x in binary.dynamic_entries if "FLAGS" in str(x.tag)
        )
        protections["RELRO"] = ("Full" if now else "Partial") if "GNU_RELRO" in segments else "None"
        protections["Stack canary"] = (
            "Import detected" if any("__stack_chk_fail" in x["name"] for x in imports) else "Not detected"
        )
    elif fmt == "PE":
        protections["ASLR compatible"] = bool(
            binary.optional_header.has(lief.PE.OptionalHeader.DLL_CHARACTERISTICS.DYNAMIC_BASE)
        )
    step = max(256, math.ceil(len(data) / 128))
    chunks = [
        {"offset": hex(i), "size": len(data[i : i + step]), "entropy": entropy(data[i : i + step])}
        for i in range(0, len(data), step)
    ]
    extracted = strings(data)
    for string in extracted:
        offset = int(string["offset"], 16)
        mapped = next(
            (
                s
                for s in sections
                if s["mapped"] and int(s["offset"], 16) <= offset < int(s["offset"], 16) + s["file_size"]
            ),
            None,
        )
        string["address"] = (
            hex(int(mapped["address"], 16) + offset - int(mapped["offset"], 16)) if mapped else None
        )
    return {
        "format": fmt,
        "architecture": str(header.architecture).split(".")[-1],
        "bits": 64 if "64" in str(header.modes) else 32,
        "endianness": str(header.endianness).split(".")[-1],
        "entrypoint": hex(int(binary.entrypoint)),
        "imagebase": hex(int(binary.imagebase)),
        "entropy": entropy(data),
        "sections": sections,
        "imports": imports,
        "exports": exports,
        "functions": funcs,
        "strings": extracted,
        "strings_truncated": len(extracted) >= 20000,
        "debug_symbols": any(n.startswith(".debug") or n == ".symtab" for n in names)
        or bool(getattr(binary, "has_debug", False)),
        "protections": protections,
        "entropy_map": chunks,
        "source": f"LIEF {lief.__version__}",
        "detection": None,
    }


def normalized_metadata(metadata: dict, analysis_base: str | None):
    """Translate file VAs to the analysis module VA space without losing source RVAs."""
    if not metadata:
        return metadata
    result = copy.deepcopy(metadata)
    original = int(result["imagebase"], 16)
    base = int(analysis_base, 16) if analysis_base else original
    delta = base - original
    result["original_imagebase"] = result["imagebase"]
    result["imagebase"] = hex(base)
    result["entrypoint"] = hex(int(result["entrypoint"], 16) + delta)
    for section in result["sections"]:
        if section.get("mapped"):
            section["address"] = hex(int(section["address"], 16) + delta)
    for string in result["strings"]:
        if string["address"] is not None:
            string["address"] = hex(int(string["address"], 16) + delta)
    return result
