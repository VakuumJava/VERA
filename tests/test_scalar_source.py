"""Cross-check generated arithmetic with GCC, concrete Python and Z3."""

import shutil
import subprocess

import pytest

from vera.analysis.scalar_solver import solve_value
from vera.analysis.scalar_source import return_source, to_c
from vera.analysis.value_flow import ValueGraph, annotate_values


def number(n, size):
    return {"size": size, "text": hex(n), "constant": hex(n), "id": f"constant:{size}:{n}"}


def node(key, size):
    return {"size": size, "id": key, "constant": None, "text": key}


def op(code, inputs, output):
    return {
        "opcode": code,
        "address": "0x1040",
        "inputs": inputs,
        "output": output,
        "id": output["id"] if output else "ret",
    }


def make_operation(code, src_bytes, dst_bytes, extra):
    x = {**node("x", src_bytes), "parameter_index": 0}
    y = node("y", dst_bytes)
    args = [{"name": "x", "size": src_bytes, "index": 0}]
    ops = [op(code, [x, *extra], y), op("RETURN", [number(0, 8), y], None)]
    return ops, args


@pytest.mark.parametrize(
    "code,src,dst,extra,inp,expected",
    [
        ("INT_SEXT", 1, 8, [], 128, 0xFFFFFFFFFFFFFF80),
        ("INT_ZEXT", 1, 8, [], 128, 128),
        ("INT_SRIGHT", 1, 1, [number(2, 4)], 0x80, 0xE0),
        ("INT_SRIGHT", 4, 4, [number(32, 4)], 0x80000000, 0xFFFFFFFF),
        ("INT_LEFT", 4, 4, [number(80, 4)], 1, 0),
        ("INT_RIGHT", 8, 8, [number(62, 4)], 0xFFFFFFFFFFFFFFFF, 3),
        ("PIECE", 1, 2, [number(0x0E, 1)], 255, 0xFF0E),
        ("PIECE", 4, 8, [number(0xFFFFEEEE, 4)], 0xEEEEFFFF, 0xEEEEFFFFFFFFEEEE),
        ("SUBPIECE", 8, 2, [number(5, 4)], 0x0022334455667788, 0x2233),
        ("INT_EQUAL", 8, 1, [number(0xFFFFFFFFFFFFFFFF, 8)], 0xFFFFFFFFFFFFFFFF, 1),
        ("INT_NOTEQUAL", 4, 1, [number(0x80000000, 4)], 0x80000000, 0),
        ("INT_LESS", 2, 1, [number(1, 2)], 65535, 0),
        ("INT_SLESS", 2, 1, [number(1, 2)], 65535, 1),
        ("INT_LESSEQUAL", 1, 1, [number(128, 1)], 127, 1),
        ("INT_SLESSEQUAL", 1, 1, [number(128, 1)], 127, 0),
        ("INT_MULT", 2, 2, [number(65535, 2)], 65535, 1),
        ("INT_2COMP", 4, 4, [], 0x80000000, 0x80000000),
        ("INT_NEGATE", 8, 8, [], 0, 0xFFFFFFFFFFFFFFFF),
        ("INT_XOR", 8, 8, [number(0xFF, 8)], 0xFFFFFFFFFFFFFFFF, 0xFFFFFFFFFFFFFF00),
        ("ROR", 1, 1, [number(3, 4)], 0x05, 0xA0),
        ("ROL", 2, 2, [number(8, 4)], 0xC0DE, 0xDEC0),
        ("CAST", 1, 1, [], 42, 42),
        ("COPY", 8, 8, [], 42, 42),
    ],
)
def test_generated_code_and_arithmetic_agree(code, src, dst, extra, inp, expected, tmp_path):
    ops, args = make_operation(code, src, dst, extra)
    result = solve_value(ops, args, {"inputs": {"x": hex(inp)}, "value_id": "y"})
    assert result["status"] == "evaluated"
    assert result["solutions"][0]["value"] == hex(expected)
    source = return_source(ops, args)
    assert source["operations"] == [{"id": "y", "address": "0x1040"}]
    if cc := shutil.which("cc"):
        # The arithmetic is entirely constructed in this test and has no external inputs.
        result_c = tmp_path / "generated.c"
        result_c.write_text(
            source["code"] + f"int main(void) {{ return compute({inp}ULL) != {expected}ULL; }}"
        )
        binary = tmp_path / "generated"
        subprocess.run(
            [cc, "-std=c99", "-Wall", "-Werror", "-O2", str(result_c), "-o", str(binary)], check=True
        )
        subprocess.run([str(binary)], check=True, timeout=5)


def test_synthetic_names_and_expression_boundaries():
    ops, args = make_operation("INT_ADD", 4, 4, [number(1, 4)])
    args[0]["name"] = ops[0]["inputs"][0]["text"] = "untrusted_text\n#error bad"
    source = return_source(ops, args)
    assert "untrusted_text" not in source["code"]
    assert "compute(uint32_t arg0)" in source["code"]
    for code in ("LOAD", "MULTIEQUAL", "CALL", "PTRADD", "INT_DIV"):
        ops[0]["opcode"] = code
        assert "reason" in return_source(ops, args)
    assert "reason" in return_source([ops[-1], ops[-1]], args)
    assert "reason" in return_source([], args)
    graph = ValueGraph([op("RETURN", [number(0, 8), number(42, 8)], None)], [])
    assert "return 0x2aULL;" in to_c(graph, "constant:8:42")["code"]


def test_reject_dimensions_dynamic_shifts_and_circular_definitions():
    for code, src, dst, extra in [
        ("INT_XOR", 1, 2, [number(2, 1)]),
        ("INT_SEXT", 1, 1, []),
        ("SUBPIECE", 4, 2, [number(3, 4)]),
        ("INT_RIGHT", 4, 4, [node("n", 4)]),
        ("INT_ADD", 16, 16, [number(1, 16)]),
        ("INT_LEFT", 8, 8, []),
    ]:
        ops, args = make_operation(code, src, dst, extra)
        facts, _ = annotate_values(ops, args)
        assert facts["y"]["status"] == "unknown"
        assert "reason" in return_source(ops, args)
    a, b = node("a", 1), node("b", 1)
    graph = ValueGraph([op("COPY", [a], b), op("COPY", [b], a)], [])
    with pytest.raises(ValueError, match="cycle"):
        graph.plan("a")


def test_value_budget_and_shared_subexpression():
    operations = []
    prev = number(1, 4)
    for i in range(129):
        nxt = node(str(i), 4)
        operations.append(op("INT_ADD", [prev, prev], nxt))
        prev = nxt
    graph = ValueGraph(operations, [])
    assert len(graph.plan("127")[1]) == 128
    with pytest.raises(ValueError, match="128"):
        graph.plan("128")
    reverse = ValueGraph(operations[::-1], [])
    with pytest.raises(ValueError, match="128"):
        reverse.plan("128")
    assert len(reverse.plan("127")[1]) == 128
    assert annotate_values(operations * 200, [])[1]
