import asyncio

import pytest

from vera.config import ida_home
from vera.engines.pool import IdaSession


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
def test_real_ida_go_stack_split_decompiles(go_sample, tmp_path):
    async def scenario():
        session = IdaSession(go_sample, tmp_path)
        try:
            summary = await session.request()
            functions = {f["name"]: f for f in summary["functions"]}
            assert {"main.main", "main.Mix"} <= functions.keys()
            helpers = [
                record
                for name, record in functions.items()
                if "morestack" in name.lower() and not record["external"]
            ]
            assert helpers, "Go stack-switch helper missing from the function summary"
            # Decompiling the stack-switch helper before its callers must not
            # poison their call analysis with a guessed Go prototype.
            await session.request("detail", address=helpers[0]["address"])
            main = await session.request("detail", address=functions["main.main"]["address"])
            assert list(tmp_path.glob("*.i64")), "worker did not save its analyzed database"
            assert main["pseudocode"].strip()
            assert any("morestack" in instruction["text"] for instruction in main["instructions"])
            assert any(operation["opcode"] == "CALL" for operation in main["operations"])
            mix = await session.request("detail", address=functions["main.Mix"]["address"])
            assert mix["pseudocode"].strip()
            assert any(
                operation["opcode"] in {"INT_XOR", "INT_AND", "INT_ADD"} for operation in mix["operations"]
            )
        finally:
            session.close()

    asyncio.run(scenario())
