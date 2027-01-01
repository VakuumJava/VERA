import asyncio
import pytest
from vera.config import ida_home
from vera.engines.compute import compute
from vera.engines.pool import IdaSession


@pytest.mark.skipif(ida_home() is None, reason="IDA is not installed")
def test_real_unicorn_and_angr_scalar_function(fixtures, tmp_path):
    async def run():
        session = IdaSession(fixtures["O0"], tmp_path)
        try:
            summary = await session.request()
            function = next(f for f in summary["functions"] if f["name"] == "transform_byte")
            detail = await session.request("detail", address=function["address"])
            recovered = await compute("recover", detail)
            assert [(s["op"], s["value"]) for s in recovered["operations"]] == [("xor", 83), ("add", 17)]
            assert recovered["original_addresses"]
            emulation = await compute(
                "emulate",
                {
                    "detail": detail,
                    "request": {"registers": {"rdi": "0x41"}, "instruction_budget": 100, "timeout_ms": 100},
                },
            )
            assert emulation["returned"], emulation
            assert int(emulation["registers"]["rax"], 16) & 255 == ((0x41 ^ 0x53) + 17) & 255
            result = await compute(
                "symbolic",
                {
                    "detail": detail,
                    "path": str(fixtures["O0"]),
                    "request": {
                        "width": 8,
                        "target": 0x64,
                        "maximum_states": 8,
                        "maximum_solutions": 4,
                        "instruction_budget": 100,
                        "timeout_seconds": 15,
                    },
                },
            )
            assert result["status"] == "satisfiable", result
            assert result["solutions"] == ["0x0"]
        finally:
            session.close()

    asyncio.run(run())
