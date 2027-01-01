import asyncio
import subprocess
from pathlib import Path

import pytest

from vera.config import ida_home
from vera.engines.pool import IdaSession


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
def test_parameter_origin_and_exact_references(tmp_path):
    source = Path(__file__).parents[1] / "fixtures/callers.c"
    binary = tmp_path / "sample"
    subprocess.run(["gcc", "-O0", "-o", str(binary), str(source)], check=True)
    binary.chmod(0o644)

    async def scenario():
        session = IdaSession(binary, tmp_path / "project")
        try:
            summary = await session.request()
            entries = {f["name"]: f["address"] for f in summary["functions"]}

            async def body(name):
                fn = await session.request("detail", address=entries[name])
                # High p-code blocks can start after the ENDBR64 entry marker,
                # which the listing retains with no p-code.
                instructions = {i["address"]: i for i in fn["instructions"]}
                assert instructions
                covered = set()
                for block in fn["cfg"]["nodes"]:
                    for ins in block["instructions"]:
                        at = ins["address"]
                        assert instructions[at] == ins
                        assert int(block["address"], 16) <= int(at, 16) <= int(block["end"], 16)
                        covered.add(at)
                assert covered
                for at in instructions.keys() - covered:
                    assert at == fn["address"]
                    assert instructions[at]["mnemonic"] == "ENDBR64"
                    assert not instructions[at]["pcode"]
                return fn

            caller = await body("main")
            scale = await body("scale")
            param = scale["parameters"][0]
            assert param["index"] == 0
            assert param["symbol_id"]
            assert {t["role"] for t in scale["line_map"] if t.get("symbol_id") == param["symbol_id"]} >= {
                "declaration",
                "read",
            }
            incoming = {r["from"] for r in scale["xrefs"] if r.get("function_address") == caller["address"]}
            sites = [
                op for op in caller["operations"] if op["address"] in incoming and op["opcode"] == "CALL"
            ]
            assert len(sites) == len(incoming) == 2
            assert {op["callee"]["call_target"] for op in sites} == {scale["address"]}
            assert {caller["values"][op["inputs"][1]["id"]]["value"] for op in sites} == {"0x1b", "0x3d"}
            via = await body("from_counter")
            pair = await body("offset_pair")
            assert len(pair["parameters"]) == 2
            call = next(op for op in via["operations"] if op["opcode"] == "CALL")
            assert via["values"][call["inputs"][1]["id"]]["status"] == "argument"
            assert via["values"][call["inputs"][2]["id"]]["value"] == "0x13"
        finally:
            session.close()

    asyncio.run(scenario())
