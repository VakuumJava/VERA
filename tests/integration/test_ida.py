import asyncio
import shutil
import subprocess
import pytest
from vera.config import ida_home
from vera.engines.compute import calculate, compute
from vera.engines.pool import IdaSession
from vera.analysis.intelligence import analyze_function, slice_function
from vera.analysis.interprocedural import collect_callees
from vera.analysis.inverter import apply
from vera.models import Transform


@pytest.mark.skipif(ida_home() is None, reason="IDA not installed")
@pytest.mark.parametrize("optimization", ["O0", "O2"])
def test_real_ida_decompiler_cfg_xref_ssa(fixtures, tmp_path, optimization, monkeypatch):
    async def scenario():
        session = IdaSession(fixtures[optimization], tmp_path)
        try:
            summary = await session.request()
            functions = {f["name"]: f for f in summary["functions"]}
            assert {
                "main",
                "transform_byte",
                "transform_buffer",
                "write_result",
                "decoy_stdout",
            } <= functions.keys()
            process_id = session.process.pid
            byte = await session.request("detail", address=functions["transform_byte"]["address"])
            assert "0x53" in byte["pseudocode"]
            assert any(o["opcode"] == "INT_XOR" for o in byte["operations"])
            assert byte["instructions"] and byte["line_map"]
            end = next(o for o in byte["operations"] if o["opcode"] == "RETURN")
            returned = end["inputs"][1]["id"]
            assert byte["values"][returned]["status"] == "computed"
            assert byte["values"][returned]["inputs"]
            source = byte["return_source"]
            assert source["value_id"] == returned
            assert "uint8_t compute(uint8_t arg0)" in source["code"]
            assert {s["operation_id"] for s in source["statements"]} <= {o["id"] for o in byte["operations"]}
            assert all(
                s["address"] in {i["address"] for i in byte["instructions"]} for s in source["statements"]
            )
            if compiler := shutil.which("cc"):
                # Compile only the generated C from our own known arithmetic fixture.
                c = tmp_path / "return.c"
                c.write_text(
                    source["code"]
                    + """
int main(void) {
    for (int x = 0; x < 256; ++x)
        if (compute(x) != (uint8_t)((x ^ 83) + 17)) return 1;
    return 0;
}
"""
                )
                binary = tmp_path / "return-test"
                subprocess.run(
                    [compiler, "-std=c99", "-O2", "-Wall", "-Werror", str(c), "-o", str(binary)], check=True
                )
                subprocess.run([str(binary)], check=True, timeout=5)
            for t in byte["line_map"]:
                line = byte["pseudocode"].splitlines()[t["line"] - 1]
                assert line[t["column"] - 1 : t["end_column"] - 1] == t["text"]
            expression = calculate(
                "value",
                {
                    "operations": byte["operations"],
                    "parameters": byte["parameters"],
                    "request": {"value_id": returned, "target": "0x23"},
                },
            )
            assert list(expression["solutions"][0]["inputs"].values()) == ["0x41"]
            assert expression["solutions"][0]["trace"][-1]["address"]
            assert expression["c_code"] == source["code"]
            lea = [i for i in byte["instructions"] if i["text"].lower().startswith("lea ")]
            if optimization == "O2" and lea:
                # Exercise the exact text sent by Assembly -> To pad.
                listing = "\n".join(i["address"] + ": " + i["text"] for i in byte["instructions"])
                pad = calculate("assembly", {"source": listing, "architecture": "auto", "preview": "example"})
                sample = pad["calculation"]["solutions"][0]
                assert sample["inputs"] == {"input:edi": "0x41"}
                assert sample["value"] == "0x23"
                assert [step["address"] for step in sample["trace"]] == [
                    i["address"]
                    for i in byte["instructions"]
                    if i["text"].lower().startswith(("xor ", "lea "))
                ]
            for query in ("0x53", "83"):
                hits = await session.request("search", kind="constant", query=query)
                assert any(h["function_address"] == byte["address"] for h in hits["items"])
            page = await session.request("search", kind="instruction", query="xor", limit=1)
            assert page["next"]
            rest = await session.request("search", kind="instruction", query="xor", start=page["next"])
            assert page["items"][0] not in rest["items"]
            assert any(h["function_address"] == byte["address"] for h in page["items"] + rest["items"])
            sliced = slice_function(byte, end["id"])
            assert any(o["opcode"] == "INT_XOR" for o in sliced["operations"])
            assert analyze_function(byte)["findings"]
            loop = await session.request("detail", address=functions["transform_buffer"]["address"])
            assert "reason" in loop["return_source"]
            callers = await session.request("search", kind="references", query=byte["address"])
            assert any(h["function_address"] == loop["address"] for h in callers["items"])
            if optimization == "O0":
                index = [t for t in loop["line_map"] if t["text"] == "i" and t.get("value_id")]
                assert len({t["symbol_id"] for t in index}) == 1
                assert len({t["value_id"] for t in index}) >= 3
                assert any(loop["values"][t["value_id"]]["value"] == "0x0" for t in index)
                assert any(loop["values"][t["value_id"]]["status"] == "merge" for t in index)
                assert not loop["warnings"]
            assert len(loop["cfg"]["nodes"]) >= 3
            assert loop["cfg"]["edges"]
            writer = await session.request("detail", address=functions["write_result"]["address"])
            assert any("fwrite" in x["name"] for x in writer["xrefs"])
            assert byte["parameters"][0]["index"] == 0
            sink = next(
                o for o in writer["operations"] if o.get("callee") and o["callee"]["name"] == "fwrite"
            )
            loaded = await collect_callees(writer, lambda address: session.request("detail", address=address))
            across = await compute(
                "slice_callees",
                {
                    **loaded,
                    "root_address": writer["address"],
                    "target": sink["id"],
                },
            )
            assert {f["name"] for f in across["functions"]} >= {
                "write_result",
                "transform_buffer",
                "transform_byte",
            }
            assert any(
                o["opcode"] == "INT_XOR" and o["function_name"] == "transform_byte"
                for o in across["operations"]
            )
            assert any(e["kind"] == "argument" for e in across["edges"])
            assert any(e["kind"] == "return" for e in across["edges"])
            assert any(b["callee"] == "fwrite" for b in across["boundaries"])
            assert across["unknown_memory"], "External I/O and buffer aliases are not proven"
            assert "decoy_stdout" not in {f["name"] for f in across["functions"]}
            # This is a callee-scoped result, not a claim about caller-side globals.
            assert any("callers" in a for a in across["assumptions"])
            for name in ("transform_buffer", "inline_buffer", "lossy_buffer", "keyed_buffer"):
                body = await session.request("detail", address=functions[name]["address"])
                helpers = await collect_callees(
                    body, lambda entry: session.request("detail", address=entry), 1, 8
                )
                recovered = await compute("recover_buffer", {"detail": body, **helpers})
                if name in {"lossy_buffer", "keyed_buffer"}:
                    assert not recovered["candidates"], recovered
                    assert recovered["rejected"]
                    continue
                assert len(recovered["candidates"]) == 1, recovered
                candidate = recovered["candidates"][0]
                assert candidate["control"]["cycle_blocks"]
                assert candidate["control"]["iteration_count"] is None
                assert candidate["mapping_verification"]["status"] == "proven"
                assert candidate["verification"]["round_trip"]
                operations = [Transform(**step) for step in candidate["operations"]]
                expected = bytes(
                    ((x ^ 83) + 17) & 255 if name == "transform_buffer" else (7 - ((x ^ 167) + 251)) & 255
                    for x in range(256)
                )
                encoded = apply(bytes(range(256)), operations)[0]
                assert encoded == expected
                namespace = {}
                exec(candidate["inverse_code"], namespace)  # Trusted, locally generated test code only.
                assert namespace["vera_inverse"](encoded) == bytes(range(256))
                if name == "transform_buffer":
                    assert {e["function_name"] for e in candidate["evidence"]} == {
                        "transform_buffer",
                        "transform_byte",
                    }
            # Recheck source references against actual IDA output, never a saved proof badge.
            from vera import listings, runtime
            from vera.api.crypto import check_source
            from vera.store.store import Store
            from vera.models import SavedPipeline, PipelineOrigin

            source_store = Store(tmp_path / "source-project")
            source_project = source_store.create_project("Source")
            source_binary = source_store.import_binary(
                source_project["id"], "fixture.elf", fixtures[optimization].read_bytes()
            )

            async def load_detail(binary_id, address):
                assert binary_id == source_binary["id"]
                return await session.request("detail", address=address)

            class Connected:
                async def is_disconnected(self):
                    return False

            monkeypatch.setattr(runtime, "store", source_store)
            monkeypatch.setattr(listings, "function_detail", load_detail)
            source_request = SavedPipeline(
                operations=[{"op": "xor", "value": 83}, {"op": "add", "value": 17}],
                origin=PipelineOrigin(
                    kind="scalar",
                    binary_sha256=source_binary["sha256"],
                    binary_name="fixture.elf",
                    function_address=byte["address"],
                    function_name="untrusted imported label",
                ),
            )
            matched = await check_source(source_project["id"], source_request, Connected())
            assert matched["status"] == "matched" and matched["mapping_verification"]["status"] == "proven"
            assert matched["function_name"] == "transform_byte", "Names come from the actual binary"
            source_request.operations[0].value = 82
            changed = await check_source(source_project["id"], source_request, Connected())
            assert changed["status"] == "changed" and changed["mapping_verification"] is None
            assert session.process.pid == process_id, "IDA worker must be reused across functions"
            graph = await session.request("callgraph")
            assert any(
                e["source"] == functions["main"]["address"]
                and e["target"] == functions["write_result"]["address"]
                for e in graph["edges"]
            )
        finally:
            session.close()

    asyncio.run(scenario())
