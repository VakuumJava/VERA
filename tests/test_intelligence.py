from vera.analysis.intelligence import analyze_function, slice_function


def value(key, constant=None):
    return {
        "id": key,
        "text": key,
        "size": 1,
        "constant": hex(constant) if constant is not None else None,
        "space": "constant" if constant is not None else "unique",
    }


def operation(key, opcode, inputs, output=None, block="0"):
    return {
        "id": key,
        "address": f"0x{0x1000 + int(key):x}",
        "block": block,
        "opcode": opcode,
        "inputs": inputs,
        "output": output,
    }


def details(ops):
    return {
        "name": "fixture",
        "operations": ops,
        "instructions": [],
        "cfg": {"nodes": [{"id": "0", "address": "0x1000", "end": "0x1000"}], "edges": []},
    }


def test_backward_slice_excludes_independent_arithmetic():
    ops = [
        operation("1", "INT_XOR", [value("input"), value("key", 83)], value("x")),
        operation("2", "INT_ADD", [value("x"), value("const", 17)], value("y")),
        operation("3", "INT_ADD", [value("unrelated"), value("const", 1)], value("decoy")),
        operation("4", "RETURN", [value("y")]),
    ]
    result = slice_function(details(ops), "4")
    assert {o["id"] for o in result["operations"]} == {"1", "2", "4"}
    assert result["unknown_memory"] is False
    forward = slice_function(details(ops), "1", "forward")
    assert {o["id"] for o in forward["operations"]} == {"1", "2", "4"}


def test_unknown_memory_keeps_possible_aliasing_store():
    ops = [
        operation("1", "STORE", [value("ptr1"), value("v")]),
        operation("2", "LOAD", [value("ptr2")], value("loaded")),
        operation("3", "RETURN", [value("loaded")]),
    ]
    result = slice_function(details(ops), "3")
    assert result["included"] == 3
    assert result["unknown_memory"]
    assert any(e["kind"] == "possible-memory" for e in result["edges"])


def test_constant_fold_preserves_modulo_and_provenance():
    op = operation("1", "INT_ADD", [value("a", 255), value("b", 1)], value("out"))
    result = analyze_function(details([op]))
    assert result["simplifications"][0]["after"] == "0"
    assert result["simplifications"][0]["verification"] == "proven"
    assert result["simplifications"][0]["address"] == op["address"]
    assert op["opcode"] == "INT_ADD"


def test_clean_does_not_expand_xor_or_reorder_addition():
    ops = [
        operation("1", "INT_XOR", [value("x"), value("key", 83)], value("out")),
        operation("2", "INT_ADD", [value("x"), value("constant", 17)], value("sum")),
    ]
    result = analyze_function(details(ops))
    assert result["simplifications"] == []
    assert len(result["findings"]) == 2


def test_clean_removes_identity_and_self_xor():
    ops = [
        operation("1", "INT_ADD", [value("x"), value("zero", 0)], value("out")),
        operation("2", "INT_XOR", [value("x"), value("x")], value("out2")),
    ]
    result = analyze_function(details(ops))
    assert [s["after"] for s in result["simplifications"]] == ["x", "0"]
    assert all(s["verification"] == "proven" for s in result["simplifications"])
