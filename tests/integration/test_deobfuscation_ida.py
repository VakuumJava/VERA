import asyncio

import pytest

from vera.config import ida_home
from vera.engines.pool import IdaSession
from vera.analysis.intelligence import analyze_function


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
def test_real_ida_deobfuscation(obfuscated, tmp_path):
    async def scenario():
        session = IdaSession(obfuscated, tmp_path)
        try:
            summary = await session.request()
            functions = {f["name"]: f for f in summary["functions"]}

            async def report(name):
                detail = await session.request("detail", address=functions[name]["address"])
                return analyze_function(detail)

            add = await report("mba_add")
            rewrite = next(
                s
                for s in add["simplifications"]
                if s["address"] in {o["address"] for o in add["data_flow"]["nodes"]}
            )
            assert rewrite["after"] in {"x + y", "y + x"}
            assert rewrite["verification"] == "proven"

            alt = await report("mba_alt")
            assert any(s["after"] in {"x + y", "y + x"} for s in alt["simplifications"])

            opaque = await report("opaque2")
            predicate = opaque["opaque_predicates"][0]
            assert predicate["verification"] == "proven"
            assert predicate["condition_value"] == "nonzero"
            assert predicate["dead_blocks"]
            assert opaque["unreachable_blocks"]
            assert "opaque" in opaque["unreachable_blocks"][0]["reason"]
            assert any(s["after"] == "0" for s in opaque["simplifications"])

            flattened = await report("flattened")
            machine = flattened["state_machines"][0]
            assert machine["variable"] == "state"
            assert machine["states"][:3] == ["0x0", "0x1", "0x2"]
            assert "0x4" in machine["states"]
            assert len(machine["comparisons"]) >= 3
            assert machine["verification"] == "heuristic"
        finally:
            session.close()

    asyncio.run(scenario())
