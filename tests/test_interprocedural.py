import asyncio
import pytest
from vera.analysis.interprocedural import collect_callees, slice_callees
from tests.test_intelligence import value, operation


def parameter(index):
    return {**value(f"arg{index}"), "parameter_index": index}


def body(address, name, operations, parameters=0):
    return {
        "address": address,
        "name": name,
        "operations": operations,
        "parameters": [{"index": i, "name": f"arg{i}", "size": 1, "type": "byte"} for i in range(parameters)],
        "cfg": {"nodes": [{"id": "0"}], "edges": []},
    }


def call(key, callee, args, output=None):
    return {
        **operation(key, "CALL", [value("target", int(callee["address"], 16)), *args], output),
        "callee": {"address": callee["address"], "name": callee["name"], "external": False},
    }


def fixture():
    child = body(
        "0x2000",
        "first_only",
        [
            operation("1", "INT_XOR", [parameter(0), value("key", 83)], value("x")),
            operation("2", "RETURN", [value("control", 0), value("x")]),
        ],
        2,
    )
    root = body(
        "0x1000",
        "root",
        [
            operation("1", "INT_ADD", [parameter(0), value("one", 1)], value("a")),
            operation("2", "INT_SUB", [parameter(1), value("two", 2)], value("decoy")),
            call("3", child, [value("a"), value("decoy")], value("result")),
            operation("4", "RETURN", [value("control", 0), value("result")]),
        ],
        2,
    )
    return root, child


def test_argument_return_binding_excludes_unused_scalar_argument():
    root, child = fixture()
    result = slice_callees({root["address"]: root, child["address"]: child}, root["address"], "4")
    root_ops = {o["original_id"] for o in result["operations"] if o["context_id"] == "c0"}
    assert "1" in root_ops and "2" not in root_ops
    assert any(o["function_name"] == "first_only" and o["opcode"] == "INT_XOR" for o in result["operations"])
    assert {"argument", "return"} <= {e["kind"] for e in result["edges"]}
    assert not result["unknown_memory"]
    assert result["functions"][1]["parameters"] == child["parameters"][:1]
    # Forward from the unused argument producer must not reach the call result.
    forward = slice_callees({root["address"]: root, child["address"]: child}, root["address"], "2", "forward")
    assert not any(o["opcode"] == "RETURN" for o in forward["operations"])


def test_same_callee_has_separate_call_contexts():
    root, child = fixture()
    root["operations"].insert(3, call("5", child, [value("decoy"), value("a")], value("ignored")))
    result = slice_callees({root["address"]: root, child["address"]: child}, root["address"], "4")
    assert len(result["functions"]) == 2
    assert not any(o["original_id"] == "5" and o["context_id"] == "c0" for o in result["operations"])
    assert all(f["call_site"] != "0x1005" for f in result["functions"])
    assert len({o["id"] for o in result["operations"]}) == len(result["operations"])


def test_unavailable_body_keeps_all_arguments_and_explicit_boundary():
    root, child = fixture()
    result = slice_callees({root["address"]: root}, root["address"], "4")
    assert any(o["original_id"] == "2" for o in result["operations"])
    assert result["boundaries"][0]["reason"] == "Function body was not loaded"
    assert result["unknown_memory"]


def test_recursive_call_stops_at_boundary():
    root, _ = fixture()
    root["operations"][2]["callee"] = {"address": root["address"], "name": "root", "external": False}
    result = slice_callees({root["address"]: root}, root["address"], "4")
    assert result["budget"]["contexts"] == 1
    assert result["boundaries"][0]["reason"] == "Recursive call boundary"


def test_unknown_memory_reaches_nested_callee_reads():
    leaf = body(
        "0x3000",
        "reader",
        [
            operation("1", "LOAD", [value("space", 1), value("ptr", 64)], value("loaded")),
            operation("2", "RETURN", [value("control", 0), value("loaded")]),
        ],
    )
    wrapper = body(
        "0x2000",
        "wrapper",
        [
            call("1", leaf, [], value("value")),
            operation("2", "RETURN", [value("control", 0), value("value")]),
        ],
    )
    root = body(
        "0x1000",
        "root",
        [
            operation("1", "STORE", [value("space", 1), value("ptr", 64), value("data", 7)]),
            call("2", wrapper, [], value("out")),
            operation("3", "RETURN", [value("control", 0), value("out")]),
        ],
    )
    result = slice_callees({b["address"]: b for b in [root, wrapper, leaf]}, root["address"], "1", "forward")
    assert any(o["function_name"] == "reader" and o["opcode"] == "LOAD" for o in result["operations"])
    assert result["unknown_memory"]


def test_argument_mismatch_does_not_guess_abi():
    root, child = fixture()
    root["operations"][2]["inputs"].pop()
    result = slice_callees({root["address"]: root, child["address"]: child}, root["address"], "4")
    assert "argument counts disagree" in result["boundaries"][0]["reason"]


def test_collection_reuses_body_and_honors_budget():
    root, child = fixture()
    root["operations"].insert(3, call("5", child, [value("a"), value("a")]))
    calls = []

    async def load(address):
        calls.append(address)
        return child

    result = asyncio.run(collect_callees(root, load))
    assert calls == [child["address"]]
    assert len(result["details"]) == 2
    limited = asyncio.run(collect_callees(root, load, max_functions=1))
    assert child["address"] in limited["failures"]


def test_invalid_target_is_rejected():
    root, child = fixture()
    with pytest.raises(ValueError, match="existing High P-code"):
        slice_callees({root["address"]: root, child["address"]: child}, root["address"], "missing")
