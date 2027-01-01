"""A Windows program built byte by byte, so the test needs no Windows compiler."""

import asyncio
import struct

import pytest

from vera.analysis.binary import inspect_binary, normalized_metadata
from vera.config import ida_home
from vera.engines.pool import IdaSession

BASE, CODE_RVA, CODE_OFFSET = 0x140000000, 0x1000, 0x200
CODE = bytes.fromhex("8d4111 c3 cccccccc cccccccc cccccccc")  # lea eax, [rcx+11h]; ret


def small_program():
    dos = b"MZ" + bytes(58) + struct.pack("<I", 0x40)
    header = b"PE\0\0" + struct.pack("<HHIIIHH", 0x8664, 1, 0, 0, 0, 240, 0x22)
    optional = struct.pack("<HBBIIIII", 0x20B, 14, 0, 0x200, 0, 0, CODE_RVA, CODE_RVA)
    optional += struct.pack("<QIIHHHHHHIIII", BASE, 0x1000, 0x200, 6, 0, 0, 0, 6, 0, 0, 0x2000, 0x200, 0)
    optional += struct.pack("<HHQQQQII", 3, 0x8160, 0x100000, 0x1000, 0x100000, 0x1000, 0, 16) + bytes(128)
    section = b".text\0\0\0" + struct.pack(
        "<IIIIIIHHI", len(CODE), CODE_RVA, 0x200, CODE_OFFSET, 0, 0, 0, 0, 0x60000020
    )
    return (dos + header + optional + section).ljust(CODE_OFFSET, b"\0") + CODE.ljust(0x200, b"\0")


@pytest.mark.skipif(ida_home() is None, reason="IDA Pro unavailable")
def test_addresses_of_a_windows_program_point_at_its_own_bytes(tmp_path):
    path = tmp_path / "small.exe"
    path.write_bytes(small_program())

    async def read():
        session = IdaSession(path, tmp_path / "ida")
        try:
            summary = await session.request()
            entry = next(f for f in summary["functions"] if f["address"] == hex(BASE + CODE_RVA))
            return summary, await session.request("detail", address=entry["address"])
        finally:
            session.close()

    summary, detail = asyncio.run(read())
    assert summary["imagebase"] == hex(BASE)
    assert "0x11" in detail["pseudocode"]
    metadata = normalized_metadata(inspect_binary(path), summary["imagebase"])
    text = next(s for s in metadata["sections"] if s["name"] == ".text")
    first = detail["instructions"][0]
    offset = int(first["address"], 16) - int(text["address"], 16) + int(text["offset"], 16)
    assert path.read_bytes()[offset:].startswith(bytes.fromhex(first["bytes"].replace(" ", "")))
