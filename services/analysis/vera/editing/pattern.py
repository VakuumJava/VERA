"""Byte signatures that survive a rebuild, and their search."""

import mmap
import re
from pathlib import Path

from vera.editing.machine import Image, decoder

MAX_LENGTH = 256
MIN_KNOWN = 10
MAX_INSTRUCTIONS = 64
CANDIDATES = 200_000


def expression(data, mask):
    """A lookahead keeps overlapping matches. The mask is one bool per fixed byte."""
    body = b"".join(re.escape(bytes([b])) if fixed else b"." for b, fixed in zip(data, mask))
    return re.compile(b"(?=" + body + b")", re.S)


def _count(view, data, mask, limit):
    found = []
    for match in expression(data, mask).finditer(view):
        found.append(match.start())
        if len(found) >= limit:
            break
    return found


def _x86_mask(instruction, low, high):
    """Keep opcodes, registers and plain numbers. Drop what the linker decides."""
    import capstone
    from capstone import x86

    size = instruction.size
    fixed = [True] * size
    encoding = instruction.encoding
    relative = capstone.x86.X86_GRP_BRANCH_RELATIVE in instruction.groups

    def drop(offset, length):
        for index in range(offset, min(size, offset + length)):
            fixed[index] = False

    for operand in instruction.operands:
        if operand.type == x86.X86_OP_MEM and encoding.disp_offset:
            absolute = operand.mem.base in (0, x86.X86_REG_RIP) and encoding.disp_size == 4
            if absolute or low <= operand.mem.disp < high:
                drop(encoding.disp_offset, encoding.disp_size)
        if operand.type == x86.X86_OP_IMM and encoding.imm_offset:
            if relative or (encoding.imm_size >= 4 and low <= operand.imm < high):
                drop(encoding.imm_offset, encoding.imm_size)
    return fixed


def _arm64_mask(instruction):
    """Branches and page addresses move between builds, so their whole word is open."""
    word = int.from_bytes(instruction.bytes, "little")
    if (
        word & 0x7C000000 == 0x14000000  # b, bl
        or word & 0xFF000010 == 0x54000000  # b.cond
        or word & 0x7C000000 == 0x34000000  # cbz, cbnz, tbz, tbnz
        or word & 0x1F000000 == 0x10000000  # adr, adrp
        or word & 0x3B000000 == 0x18000000  # ldr literal
    ):
        return [False] * 4
    return [True] * 4


def create(path, sections, runs, architecture, address, length=None):
    """A signature of the original bytes from ``address``.

    With ``length`` it covers exactly that range. Without it, it grows one
    instruction at a time until the file holds a single match. A few bytes that
    are unique here by chance would match unrelated code in another build, so it
    never stops before ``MIN_KNOWN`` fixed bytes.
    """
    image = Image(path, sections, runs, architecture)
    section = image.section(address)
    code = "EXEC" in section["flags"].upper() and image.kind is not None
    want = min(length or MAX_LENGTH, MAX_LENGTH)
    if length and length > MAX_LENGTH:
        raise ValueError(f"Select up to {MAX_LENGTH} bytes for a signature")
    data = image.read(address, want, edited=False)
    low = min(int(s["address"], 16) for s in image.sections)
    high = max(int(s["address"], 16) + max(s["size"], s["file_size"]) for s in image.sections)
    # Small addresses look like ordinary numbers in a file linked at zero.
    low = max(low, 0x1000)
    pieces = []
    used = 0
    if code:
        for instruction in decoder(image.kind, detail=True).disasm(data, address):
            if len(pieces) >= MAX_INSTRUCTIONS:
                break
            mask = _arm64_mask(instruction) if image.kind == "arm64" else _x86_mask(instruction, low, high)
            pieces.append((bytes(instruction.bytes), mask, instruction))
            used += instruction.size
        if not pieces:
            raise ValueError("The bytes at this address do not decode as instructions")
    if not code or (length and used < len(data)):
        step = len(data) - used if length else 4
        for start in range(used, len(data), max(1, step)):
            part = data[start : start + max(1, step)]
            pieces.append((part, [True] * len(part), None))
    value, mask, rows, matches = b"", [], [], None
    capped = False
    with image.path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as view:
        for part, fixed, instruction in pieces:
            value += part
            mask += fixed
            rows.append(
                {
                    "address": hex(address + len(value) - len(part)),
                    "bytes": part.hex(" "),
                    "mask": "".join("x" if f else "?" for f in fixed),
                    "text": f"{instruction.mnemonic} {instruction.op_str}".strip() if instruction else None,
                }
            )
            if length or sum(mask) < MIN_KNOWN:
                continue
            if matches is None:
                matches = _count(view, value, mask, CANDIDATES)
                capped = len(matches) >= CANDIDATES
                if capped:
                    matches = None
                    continue
            else:
                grown = expression(value, mask)
                matches = [at for at in matches if grown.match(view, at)]
            if len(matches) == 1:
                break
        # Open bytes at the end add no information.
        while len(mask) > 1 and not mask[-1]:
            mask.pop()
            value = value[:-1]
        if not any(mask):
            raise ValueError("Every byte here depends on the build. Start at another instruction.")
        matches = _count(view, value, mask, 1000)
        total = len(view)
    return {
        "address": hex(address),
        "offset": hex(image.offset(address)),
        "section": section["name"],
        "length": len(value),
        "bytes": value.hex(),
        "mask": "".join("x" if f else "?" for f in mask),
        "items": rows,
        "matches": len(matches),
        "capped": len(matches) >= 1000,
        "offsets": [hex(m) for m in matches[:20]],
        "searched": total,
        "code": code,
        "edited": bool(image.read(address, len(value)) != value),
    }


def parse(query):
    """``48 8b ?? 4? ?5`` into byte classes. ``None`` when the query has no wildcard."""
    raw = query.strip().lower().removeprefix("0x")
    if "?" not in raw:
        return None
    tokens = raw.split() if re.search(r"\s", raw) else re.findall("..?", raw)
    parts = []
    for token in tokens:
        if token in ("?", "??"):
            parts.append(None)
        elif re.fullmatch(r"[0-9a-f?]{2}", token):
            high, low = token
            highs = range(16) if high == "?" else [int(high, 16)]
            lows = range(16) if low == "?" else [int(low, 16)]
            parts.append(bytes(h * 16 + n for h in highs for n in lows))
        else:
            raise ValueError("Use complete hexadecimal bytes and ?? for any byte, for example 48 8b ?? 05")
    if all(part is None for part in parts):
        raise ValueError("A pattern needs at least one known byte")
    if len(parts) > MAX_LENGTH:
        raise ValueError(f"A pattern can hold up to {MAX_LENGTH} bytes")
    return parts


def search(path, parts, start, limit):
    body = b"".join(
        b"."
        if part is None
        else re.escape(part)
        if len(part) == 1
        else b"[" + b"".join(b"\\x%02x" % b for b in part) + b"]"
        for part in parts
    )
    needle = re.compile(b"(?=" + body + b")", re.S)
    hits, cursor = [], None
    with Path(path).open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as view:
        size = len(view)
        for match in needle.finditer(view, start):
            if len(hits) >= limit:
                cursor = match.start()
                break
            at = match.start()
            hits.append((at, view[at : at + max(16, len(parts))]))
    return hits, cursor, size
