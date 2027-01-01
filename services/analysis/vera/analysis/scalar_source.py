"""Render one checked SSA data expression as a self-contained C99 function.

Only generated names, type widths and parsed integers can enter the source.
No binary strings, debug names, annotations or user text are interpolated.
"""

from vera.analysis.value_flow import ARITHMETIC, COMPARE, UNARY, ValueGraph, scaled_sum

LABELS = {
    "COPY": "value",
    "INT_ZEXT": "widened",
    "INT_SEXT": "extended",
    "INT_ADD": "sum",
    "LEA": "offset",
    "INT_SUB": "difference",
    "INT_MULT": "product",
    "INT_AND": "masked",
    "INT_OR": "combined",
    "INT_XOR": "mixed",
    "INT_NEGATE": "inverted",
    "INT_2COMP": "negated",
    "INT_LEFT": "shifted",
    "INT_SRIGHT": "shifted",
    "INT_RIGHT": "shifted",
    "ROL": "rotated",
    "ROR": "rotated",
}


def literal(value, width):
    return hex(value) + ("ULL" if width == 64 else "U")


def c_expression(op, names):
    code = op["opcode"]
    inputs = op["inputs"]
    width = op["output"]["size"] * 8
    src = inputs[0]["size"] * 8

    def operand(index):
        node = inputs[index]
        size = node["size"] * 8
        if node["constant"] is not None:
            return literal(int(node["constant"], 16), size)
        # Widen before arithmetic to prevent signed integer promotion overflow.
        return ("(uint32_t)" if size < 32 else "") + names[index]

    a = operand(0)
    if code in {"COPY", "CAST", "INT_ZEXT"}:
        return a
    if code == "INT_SEXT":
        sign = literal(1 << (src - 1), width)
        return f"(({a}) ^ {sign}) - {sign}"
    if code in UNARY:
        return f"{UNARY[code][0]}{a}"
    b = operand(1)
    if code in ARITHMETIC:
        return f"{a} {ARITHMETIC[code][0]} {b}"
    if code == "LEA":
        return scaled_sum(op, [a, b], "ULL" if width == 64 else "U")
    if code in COMPARE:
        comparison = COMPARE[code][0].removeprefix("signed ")
        if code in {"INT_SLESS", "INT_SLESSEQUAL"}:
            # Bias both operands to keep comparison portable in C99.
            sign = literal(1 << (src - 1), src)
            a, b = f"({a} ^ {sign})", f"({b} ^ {sign})"
        return f"{a} {comparison} {b}"
    if code == "PIECE":
        return f"((uint{max(width, 32)}_t){a} << {width - src}) | {b}"
    count = int(inputs[1]["constant"], 16)
    if code == "SUBPIECE":
        return f"{a} >> {count * 8}" if count else a
    if not count:
        return a
    if code in {"ROL", "ROR"} and count < width:
        n = count if code == "ROL" else width - count
        return f"({a} << {n}) | ({a} >> {width - n})"
    if code == "INT_SRIGHT":
        fill = literal(((1 << min(count, width)) - 1) << max(width - count, 0), width)
        upper = f"(({a} >> {width - 1}) ? {fill} : 0U)"
        return f"({a} >> {count}) | {upper}" if count < width else upper
    if code in {"INT_LEFT", "INT_RIGHT"}:
        if count >= width:
            return "0U"
        return f"{a} {'<<' if code == 'INT_LEFT' else '>>'} {count}"
    raise ValueError(f"Unsupported C expression {code}")


def to_c(graph, key):
    args, steps = graph.plan(key)
    widths = [v["size"] for v in [graph.nodes[key], *args, *(op["output"] for op in steps)]]
    if any(size not in {1, 2, 4, 8} for size in widths):
        raise ValueError("C export supports 8, 16, 32 and 64-bit integer values")

    names = {node["id"]: f"arg{i}" for i, node in enumerate(args)}
    arguments = [
        {"name": names[v["id"]], "id": v["id"], "label": v["text"], "width": v["size"] * 8} for v in args
    ]
    signature = ", ".join(f"uint{v['width']}_t {v['name']}" for v in arguments) or "void"
    result = graph.nodes[key]
    header = f"uint{result['size'] * 8}_t compute({signature}) {{"
    statements, counts = [], {}
    for op in steps:
        node = op["output"]
        if op["opcode"] in {"COPY", "CAST"}:
            # Keep the provenance of elided copies outside the generated file.
            value = op["inputs"][0]
            names[node["id"]] = (
                literal(int(value["constant"], 16), value["size"] * 8)
                if value["constant"] is not None
                else names[value["id"]]
            )
            continue
        label = LABELS.get(op["opcode"], "condition" if op["opcode"] in COMPARE else "value")
        counts[label] = counts.get(label, 0) + 1
        name = label if counts[label] == 1 else f"{label}{counts[label]}"
        expression = c_expression(op, [names.get(v["id"]) for v in op["inputs"]])
        width = node["size"] * 8
        # An explicit conversion is intentional modular narrowing.
        rhs = f"(uint{width}_t)({expression})" if width < 32 or op["opcode"] == "SUBPIECE" else expression
        statements.append(
            {
                "name": name,
                "value_id": node["id"],
                "address": op.get("address"),
                "operation_id": op["id"],
                "text": f"    const uint{width}_t {name} = {rhs};",
            }
        )
        names[node["id"]] = name
    final = (
        literal(int(result["constant"], 16), result["size"] * 8)
        if result["constant"] is not None
        else names[key]
    )
    body = [header, *(line["text"] for line in statements), f"    return {final};", "}"]
    return {
        "code": "\n".join(["#include <stdint.h>", "", *body, ""]),
        "header": header,
        "statements": statements,
        "result": final,
        "value_id": key,
        "arguments": arguments,
        "operations": [{"id": op["id"], "address": op.get("address")} for op in steps],
    }


def return_source(operations, parameters):
    returns = [o for o in operations if o["opcode"] == "RETURN" and len(o["inputs"]) == 2]
    if len(returns) != 1:
        return {"reason": "Select a function with one scalar return expression."}
    try:
        return to_c(ValueGraph(operations, parameters), returns[0]["inputs"][1]["id"])
    except ValueError as exc:
        return {"reason": str(exc)}
