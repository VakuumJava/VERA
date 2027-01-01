from copy import deepcopy

import pytest

from vera.analysis.buffer_recovery import recover_buffers
from vera.analysis.inverter import apply
from vera.models import Transform
from vera.analysis.recovery import recover_scalar
from test_intelligence import value, operation, details


def operand(key, size=1, constant=None, parameter=None):
    return {**value(key, constant), "size": size, "parameter_index": parameter}


def function(ops, address="0x1000", params=None):
    return {**details(ops), "address": address, "parameters": params or []}


def buffer(steps):
    space, pointer = operand("space", 4, 0x1B1), operand("in", 8, parameter=1)
    ops = [operation("1", "LOAD", [space, pointer], operand("byte")), *steps]
    ops.append(operation("99", "STORE", [space, operand("out", 8, parameter=0), steps[-1]["output"]]))
    return function(ops, params=[{"index": 0, "size": 8}, {"index": 1, "size": 8}])


def test_widened_signed_arithmetic_and_low_byte_truncation():
    detail = buffer(
        [
            operation("2", "INT_SEXT", [operand("byte")], operand("wide", 4)),
            operation("3", "INT_SUB", [operand("constant", 4, 263), operand("wide", 4)], operand("sub", 4)),
            operation("4", "SUBPIECE", [operand("sub", 4), operand("offset", 4, 0)], operand("result")),
        ]
    )
    candidate = recover_buffers(detail)["candidates"][0]
    assert candidate["mapping_verification"]["status"] == "proven"
    assert candidate["verification"]["round_trip"]
    chain = [Transform(**s) for s in candidate["operations"]]
    assert apply(bytes(range(256)), chain)[0] == bytes((263 - x) & 255 for x in range(256))
    assert candidate["input"]["address"] == "0x1001"
    assert candidate["output"]["address"] == "0x1063"
    assert candidate["control"]["iteration_count"] is None


@pytest.mark.parametrize("opcode", ["INT_AND", "INT_RIGHT", "MULTIEQUAL", "INDIRECT"])
def test_unsupported_and_lossy_expressions_never_claim_inverse(opcode):
    result = recover_buffers(
        buffer([operation("2", opcode, [operand("byte"), operand("key", constant=15)], operand("out"))])
    )
    assert not result["candidates"]
    assert opcode in result["rejected"][0]["reason"]


def test_unknown_key_and_missing_helper_have_explicit_reasons():
    detail = buffer(
        [operation("2", "INT_XOR", [operand("byte"), operand("key", parameter=2)], operand("result"))]
    )
    assert "variable key" in recover_buffers(detail)["rejected"][0]["reason"]
    detail["operations"][1]["opcode"] = "CALL"
    assert "unavailable" in recover_buffers(detail)["rejected"][0]["reason"]


def test_byte_helper_binding_and_side_effect_rejection():
    helper = function(
        [
            operation(
                "10", "INT_XOR", [operand("arg", parameter=0), operand("key", constant=83)], operand("y")
            ),
            operation("11", "RETURN", [operand("target", 8, 0), operand("y")]),
        ],
        "0x2000",
        [{"index": 0, "size": 1}],
    )
    call = operation("2", "CALL", [operand("target", 8, 0x2000), operand("byte")], operand("result"))
    call["callee"] = {"address": "0x2000", "external": False}
    detail = buffer([call])
    result = recover_buffers(detail, {helper["address"]: helper})
    candidate = result["candidates"][0]
    assert candidate["operations"][0]["value"] == 83
    assert {e["function_address"] for e in candidate["evidence"]} == {"0x1000", "0x2000"}
    helper["operations"].append(operation("12", "STORE", [operand("a"), operand("b"), operand("c")]))
    assert not recover_buffers(detail, {helper["address"]: helper})["candidates"]


def test_scalar_parameter_must_be_recovered_not_an_unbound_register():
    detail = function(
        [
            operation(
                "1", "INT_XOR", [operand("arg", parameter=0), operand("key", constant=83)], operand("y")
            ),
            operation("2", "RETURN", [operand("target", 8, 0), operand("y")]),
        ],
        params=[{"index": 0, "size": 1}],
    )
    assert recover_scalar(detail)["mapping_verification"]["status"] == "proven"
    detail["operations"][0]["inputs"][0]["parameter_index"] = None
    with pytest.raises(ValueError, match="recovered byte parameter"):
        recover_scalar(detail)


def test_high_byte_truncation_and_cycles_are_not_silently_discarded():
    detail = buffer(
        [
            operation("2", "INT_ZEXT", [operand("byte")], operand("wide", 4)),
            operation("3", "INT_ADD", [operand("wide", 4), operand("key", 4, 255)], operand("sum", 4)),
            operation("4", "SUBPIECE", [operand("sum", 4), operand("offset", 4, 1)], operand("result")),
        ]
    )
    assert not recover_buffers(detail)["candidates"]
    detail = buffer([operation("2", "COPY", [operand("result")], operand("result"))])
    assert "Cyclic" in recover_buffers(detail)["rejected"][0]["reason"]


def test_store_budget_and_evidence_do_not_mutate_original_ir():
    detail = buffer(
        [operation("2", "INT_ADD", [operand("byte"), operand("key", constant=17)], operand("result"))]
    )
    store = detail["operations"][-1]
    detail["operations"].extend({**store, "id": str(i)} for i in range(100, 132))
    original = deepcopy(detail)
    result = recover_buffers(detail)
    assert result["truncated"] and result["stores_examined"] == 32 and result["stores_total"] == 33
    assert detail == original
