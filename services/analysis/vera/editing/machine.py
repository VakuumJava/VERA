"""Decode, assemble and describe machine code. Runs in a bounded child process."""

from pathlib import Path

from vera.editing.patches import decode_runs, overlay

X64 = {"X86_64", "AMD64"}
X86 = {"I386", "I486", "X86"}
ARM64 = {"AARCH64", "ARM64"}
ARM64_NOP = bytes.fromhex("1f2003d5")


def family(architecture):
    name = architecture.upper()
    if name in X64:
        return "x64"
    if name in X86:
        return "x86"
    return "arm64" if name in ARM64 else None


def decoder(kind, detail=False):
    import capstone

    modes = {
        "x64": (capstone.CS_ARCH_X86, capstone.CS_MODE_64),
        "x86": (capstone.CS_ARCH_X86, capstone.CS_MODE_32),
        "arm64": (capstone.CS_ARCH_ARM64, capstone.CS_MODE_LITTLE_ENDIAN),
    }
    if kind not in modes:
        raise ValueError("Instructions can be read and changed on x86, x86-64 and AArch64 only")
    engine = capstone.Cs(*modes[kind])
    engine.detail = detail
    return engine


def _row(instruction):
    text = f"{instruction.mnemonic} {instruction.op_str}".strip()
    return {
        "address": hex(instruction.address),
        "bytes": bytes(instruction.bytes).hex(" "),
        "text": text,
    }


def listing(kind, data, address):
    """Instructions of the whole range. A tail that is not code is one honest ``db`` row."""
    rows, used = [], 0
    for instruction in decoder(kind).disasm(data, address):
        rows.append(_row(instruction))
        used += instruction.size
    if used < len(data):
        tail = data[used:]
        rows.append(
            {
                "address": hex(address + used),
                "bytes": tail.hex(" "),
                "text": "db " + ", ".join(f"0x{b:02x}" for b in tail),
            }
        )
    return rows


class Image:
    """File bytes with edits, addressed the way the analysis addresses them."""

    def __init__(self, path, sections, runs, architecture):
        self.path, self.runs = Path(path), decode_runs(runs)
        self.kind = family(architecture)
        self.sections = [s for s in sections if s.get("mapped") and s.get("file_size")]

    def section(self, address):
        for s in self.sections:
            start = int(s["address"], 16)
            if start <= address < start + s["file_size"]:
                return s
        raise ValueError("This address has no bytes in the file")

    def read(self, address, length, edited=True):
        section = self.section(address)
        start = int(section["address"], 16)
        length = min(length, start + section["file_size"] - address)
        offset = int(section["offset"], 16) + address - start
        with self.path.open("rb") as stream:
            stream.seek(offset)
            data = stream.read(length)
        return overlay(data, offset, self.runs) if edited else data

    def offset(self, address):
        section = self.section(address)
        return int(section["offset"], 16) + address - int(section["address"], 16)


def nops(kind, length):
    if kind == "arm64":
        if length % 4:
            raise ValueError("An AArch64 change must cover whole instructions")
        return ARM64_NOP * (length // 4)
    return b"\x90" * length


def _x86_options(code, entry, kind):
    first = code[0]
    size = len(code)
    options = []
    if 0x70 <= first <= 0x7F and size == 2:
        options += [
            ("always", "Always jump", b"\xeb" + code[1:]),
            ("invert", "Invert the condition", bytes([first ^ 1]) + code[1:]),
        ]
    elif first == 0x0F and size == 6 and 0x80 <= code[1] <= 0x8F:
        # The one-byte NOP keeps the end address, so the displacement stays valid.
        options += [
            ("always", "Always jump", b"\x90\xe9" + code[2:]),
            ("invert", "Invert the condition", bytes([0x0F, code[1] ^ 1]) + code[2:]),
        ]
    elif first == 0xE8 and size == 5:
        options += [
            ("zero", "Skip the call, result 0", b"\x31\xc0" + nops(kind, 3)),
            ("one", "Skip the call, result 1", b"\xb8\x01\x00\x00\x00"),
        ]
    if entry:
        options += [
            ("return0", "Return 0 at once", b"\x31\xc0\xc3"),
            ("return1", "Return 1 at once", b"\xb8\x01\x00\x00\x00\xc3"),
        ]
    return options


def _arm64_options(code, entry):
    word = int.from_bytes(code, "little")
    options = []

    def put(key, label, *words):
        options.append((key, label, b"".join(w.to_bytes(4, "little") for w in words)))

    if word & 0xFF000010 == 0x54000000 and word & 0xF < 0xE:
        distance = (word >> 5) & 0x7FFFF
        distance = distance | 0x3F80000 if distance & 0x40000 else distance
        put("always", "Always jump", 0x14000000 | distance)
        put("invert", "Invert the condition", word ^ 1)
    elif word & 0x7E000000 in (0x34000000, 0x36000000):  # cbz / cbnz, tbz / tbnz
        put("invert", "Invert the condition", word ^ (1 << 24))
    elif word & 0xFC000000 == 0x94000000:
        put("zero", "Skip the call, result 0", 0xD2800000)
        put("one", "Skip the call, result 1", 0xD2800020)
    if entry:
        put("return0", "Return 0 at once", 0xD2800000, 0xD65F03C0)
        put("return1", "Return 1 at once", 0xD2800020, 0xD65F03C0)
    return options


def _cover(image, address, length, limit=64):
    """Original instructions from ``address`` until at least ``length`` bytes are covered."""
    rows, covered = [], 0
    data = image.read(address, max(length, 1) + 32)
    for instruction in decoder(image.kind).disasm(data, address):
        if covered >= length or len(rows) >= limit:
            break
        rows.append(_row(instruction))
        covered += instruction.size
    if covered < length or not rows:
        raise ValueError("The bytes at this address do not decode as instructions")
    return rows, covered


def _change(image, address, code):
    """Pad a change to an instruction boundary and show both sides."""
    replaced, covered = _cover(image, address, len(code))
    padded = code + nops(image.kind, covered - len(code))
    return {
        "bytes": padded.hex(),
        "replaces": replaced,
        "listing": listing(image.kind, padded, address),
        "padding": covered - len(code),
    }


def options(path, sections, runs, architecture, address, entry=False):
    """Ready-made edits for one instruction. Each one is decoded again before it is offered."""
    image = Image(path, sections, runs, architecture)
    current, size = _cover(image, address, 1)
    code = image.read(address, size)
    choices = [("nop", "Remove", nops(image.kind, size))]
    choices += _arm64_options(code, entry) if image.kind == "arm64" else _x86_options(code, entry, image.kind)
    result = []
    for key, label, value in choices:
        try:
            result.append({"id": key, "label": label, **_change(image, address, value)})
        except ValueError:
            continue
    return {
        "address": hex(address),
        "offset": hex(image.offset(address)),
        "current": current[0],
        "options": result,
    }


def _absolute(kind, code, address, source):
    """Keystone encodes ``fs:[0x28]`` relative to rip, which reads another address.

    Rewrite the operand to the absolute form with a SIB byte. The caller decodes
    the result again, so the reader always sees what the bytes do.
    """
    import capstone
    from capstone import x86

    if kind != "x64" or "rip" in source.lower():
        return code
    instruction = next(decoder(kind, detail=True).disasm(code, address), None)
    if instruction is None or instruction.size != len(code):
        return code
    segments = {x86.X86_REG_FS, x86.X86_REG_GS}
    for operand in instruction.operands:
        if (
            operand.type == capstone.x86.X86_OP_MEM
            and operand.mem.segment in segments
            and operand.mem.base == x86.X86_REG_RIP
        ):
            at, disp = instruction.encoding.modrm_offset, instruction.encoding.disp_offset
            target = (operand.mem.disp + address + len(code)) & 0xFFFFFFFF
            return (
                code[:at]
                + bytes([code[at] & 0xF8 | 4, 0x25])
                + target.to_bytes(4, "little")
                + code[disp + 4 :]
            )
    return code


def encode(kind, text, address):
    """Machine code of typed instructions, one at a time from ``address``."""
    try:
        import keystone
    except ImportError as exc:
        raise ValueError("This build has no assembler. Ready changes and HEX editing still work.") from exc

    modes = {
        "x64": (keystone.KS_ARCH_X86, keystone.KS_MODE_64),
        "x86": (keystone.KS_ARCH_X86, keystone.KS_MODE_32),
        "arm64": (keystone.KS_ARCH_ARM64, keystone.KS_MODE_LITTLE_ENDIAN),
    }
    engine = keystone.Ks(*modes[kind])
    lines = [part.strip() for line in text.splitlines() for part in line.split("//")[0].split(";")]
    code = b""
    for line in filter(None, lines):
        try:
            part, _count = engine.asm(line, address + len(code), as_bytes=True)
        except keystone.KsError as exc:
            reason = str(exc).split(" (KS_")[0]
            raise ValueError(
                f"The assembler rejected “{line[:80]}”: {reason}. Use numeric addresses."
            ) from exc
        if not part:
            raise ValueError(f"The assembler produced no bytes for “{line[:80]}”")
        code += _absolute(kind, bytes(part), address + len(code), line)
        if len(code) > 512:
            raise ValueError("One change can hold up to 512 bytes of code")
    if not code:
        raise ValueError("Enter an instruction, for example mov eax, 1")
    return code


def assemble(path, sections, runs, architecture, address, text):
    """Bytes for typed instructions, decoded again so the reader sees what they mean."""
    image = Image(path, sections, runs, architecture)
    decoder(image.kind)
    code = encode(image.kind, text, address)
    return {
        "address": hex(address),
        "offset": hex(image.offset(address)),
        **_change(image, address, code),
    }


def edited_listing(path, sections, runs, architecture, instructions):
    """Decode the instructions a patch touched. Untouched code is not repeated."""
    image = Image(path, sections, runs, architecture)
    groups, index = [], 0
    rows = [(int(address, 16), bytes.fromhex(value)) for address, value in instructions]
    engine = decoder(image.kind)
    while index < len(rows):
        address, original = rows[index]
        if image.read(address, len(original)) == original:
            index += 1
            continue
        start, begin = address, index
        end = address + len(original)
        # Continue until the new code and the old listing agree on a boundary
        # again and the next original instruction is unchanged.
        while True:
            index += 1
            follows = index < len(rows) and rows[index][0] == end
            changed = follows and image.read(end, len(rows[index][1])) != rows[index][1]
            if not changed:
                data = image.read(start, end - start)
                if index - begin > 64 or sum(i.size for i in engine.disasm(data, start)) == len(data):
                    break
            if not follows:
                break
            end = rows[index][0] + len(rows[index][1])
        data = image.read(start, end - start)
        groups.append(
            {
                "after": hex(rows[index - 1][0]),
                "replaces": [hex(a) for a, _ in rows[begin:index]],
                "listing": listing(image.kind, data, start),
            }
        )
    return {"groups": groups}
