"""Numeric examples for one pure integer expression, with a portable Python/Z3 reproduction.

No machine instructions, dynamic evaluation, binary text or user-provided code
are run. Only allowlisted operators, generated identifiers and numbers are emitted.
"""

from time import monotonic

import z3

from vera.analysis.value_flow import ARITHMETIC, COMPARE, UNARY, ValueGraph, arithmetic, parse_integer
from vera.analysis.scalar_source import to_c

TIME_LIMIT_MS = 3000
MAX_SOLUTIONS = 8


def symbolic_step(op, args, names):
    """Construct an SMT term and its equivalent flat Python source line."""
    code = op["opcode"]
    bits = op["output"]["size"] * 8
    a, x = args[0], names[0]
    if code in UNARY:
        symbol, fn = UNARY[code]
        return fn(a), f"{symbol}{x}"
    if code in {"CAST", "COPY"}:
        return a, x
    if code in {"INT_ZEXT", "INT_SEXT"}:
        extra = bits - a.size()
        cast = z3.ZeroExt if code == "INT_ZEXT" else z3.SignExt
        return cast(extra, a), f"z3.{cast.__name__}({extra}, {x})"
    b, y = args[1], names[1]
    if code in ARITHMETIC:
        symbol, fn = ARITHMETIC[code]
        return fn(a, b), f"{x} {symbol} {y}"
    if code == "LEA":
        return a + b * args[2] + args[3], f"{x} + {y} * {names[2]} + {names[3]}"
    if code in COMPARE:
        if code in {"INT_LESS", "INT_LESSEQUAL"}:
            cmp = z3.ULT if code == "INT_LESS" else z3.ULE
            condition, source = cmp(a, b), f"z3.{cmp.__name__}({x}, {y})"
        else:
            symbol, fn = COMPARE[code]
            condition, source = fn(a, b), f"{x} {symbol.removeprefix('signed ')} {y}"
        return (
            z3.If(condition, z3.BitVecVal(1, 8), z3.BitVecVal(0, 8)),
            f"z3.If({source}, z3.BitVecVal(1, 8), z3.BitVecVal(0, 8))",
        )
    if code == "PIECE":
        return z3.Concat(a, b), f"z3.Concat({x}, {y})"
    # Shift counts and extraction offsets have been checked to be constants.
    count = b.as_long()
    if code == "SUBPIECE":
        lo = count * 8
        hi = lo + bits - 1
        return z3.Extract(hi, lo, a), f"z3.Extract({hi}, {lo}, {x})"
    if code in {"ROR", "ROL"}:
        rotate = z3.RotateRight if code == "ROR" else z3.RotateLeft
        count %= bits
        return rotate(a, count), f"z3.{rotate.__name__}({x}, {count})"
    count = min(bits, count)
    if code == "INT_LEFT":
        return a << count, f"{x} << {count}"
    if code == "INT_SRIGHT":
        return a >> count, f"{x} >> {count}"
    if code == "INT_RIGHT":
        return z3.LShR(a, count), f"z3.LShR({x}, {count})"
    raise ValueError(f"Unsupported operation {code}")


def generate(graph, key, args, steps):
    terms, names = {}, {}
    lines = [
        "# VERA | one fixed-width integer expression",
        "# Requires Python 3 and z3-solver. No binary is needed.",
        "# Inputs are bit patterns. This does not constrain paths, calls or memory.",
        "import z3",
        "",
    ]
    for index, node in enumerate(args):
        name = f"arg{index}"
        bits = node["size"] * 8
        names[node["id"]] = name
        terms[node["id"]] = z3.BitVec(name, bits)
        lines.append(f"{name} = z3.BitVec('{name}', {bits})")

    def resolve(node):
        k = node["id"]
        if k not in terms:
            n = int(node["constant"], 16)
            width = node["size"] * 8
            terms[k] = z3.BitVecVal(n, width)
            names[k] = f"z3.BitVecVal({hex(n)}, {width})"
        return terms[k], names[k]

    for index, op in enumerate(steps):
        args_smt, refs = zip(*(resolve(v) for v in op["inputs"]))
        term, expression = symbolic_step(op, args_smt, refs)
        k = op["output"]["id"]
        terms[k], names[k] = term, f"v{index}"
        lines.append(f"v{index} = {expression}")
    term, source = resolve(graph.nodes[key])
    lines += [f"result = {source}", "", "s = z3.Solver()", f"s.set(timeout={TIME_LIMIT_MS})"]
    return terms, names, term, lines


def replay(steps, given, output):
    """Check a model with independent Python integer arithmetic, including wrapping."""
    values = given.copy()

    def read(node):
        return int(node["constant"], 16) if node["constant"] is not None else values[node["id"]]

    trace = []
    for op in steps:
        result = arithmetic(op, [read(v) for v in op["inputs"]])
        values[op["output"]["id"]] = result
        trace.append(
            {
                "id": op["output"]["id"],
                "operation_id": op["id"],
                "address": op.get("address"),
                "line": op.get("line"),
                "opcode": op["opcode"],
                "value": hex(result),
                "width": op["output"]["size"] * 8,
            }
        )
    return read(output), trace


def solve_value(operations, parameters, request, *, include_c=False):
    graph = ValueGraph(operations, parameters)
    key = request["value_id"]
    args, steps = graph.plan(key)
    nodes = {v["id"]: v for v in args}
    inputs = request.get("inputs", {})
    if set(inputs) - nodes.keys():
        raise ValueError("These inputs do not belong to the selected expression")
    target = request.get("target")
    if target is None and inputs.keys() != nodes.keys():
        raise ValueError("Supply every argument to calculate a value, or set a target to solve for inputs")
    width = graph.nodes[key]["size"] * 8
    terms, names, term, lines = generate(graph, key, args, steps)
    solver = z3.Solver()
    for k in nodes:
        if k in inputs:
            n = parse_integer(inputs[k], nodes[k]["size"] * 8)
            solver.add(terms[k] == n)
            lines.append(f"s.add({names[k]} == {hex(n)})")
    if target is not None:
        goal = parse_integer(target, width)
        solver.add(term == goal)
        lines.append(f"s.add(result == {hex(goal)})")
    variables = [terms[k] for k in nodes]
    lines += [
        f"arguments = [{', '.join(names[k] for k in nodes)}]",
        f"for index in range({MAX_SOLUTIONS}):",
        "    status = s.check()",
        "    if status != z3.sat:",
        "        if status == z3.unknown:",
        "            print('Unknown:', s.reason_unknown())",
        "        elif index == 0:",
        "            print('No solution for this expression')",
        "        break",
        "    model = s.model()",
        "    values = [model.eval(arg, model_completion=True) for arg in arguments]",
        "    print({str(k): hex(v.as_long()) for k, v in zip(arguments, values)},",
        "          '->', hex(model.eval(result, model_completion=True).as_long()))",
        "    if not arguments:",
        "        break",
        "    s.add(z3.Or([k != v for k, v in zip(arguments, values)]))",
        "",
    ]
    results = []
    complete, error = False, None
    deadline = monotonic() + TIME_LIMIT_MS / 1000
    for _ in range(MAX_SOLUTIONS + 1):
        remaining = int((deadline - monotonic()) * 1000)
        if remaining <= 0:
            error = "The 3-second solver budget expired."
            break
        solver.set(timeout=remaining)
        status = solver.check()
        if status == z3.unknown:
            error = f"Z3 returned unknown ({solver.reason_unknown()})."
            break
        if status == z3.unsat:
            complete = True
            break
        if len(results) == MAX_SOLUTIONS:
            break
        model = solver.model()
        given = {k: model.eval(terms[k], model_completion=True).as_long() for k in nodes}
        actual, trace = replay(steps, given, graph.nodes[key])
        if actual != model.eval(term, model_completion=True).as_long() or (
            target is not None and actual != goal
        ):
            raise RuntimeError("Independent arithmetic replay disagreed with the solver. Result withheld.")
        results.append(
            {
                "inputs": {k: hex(v) for k, v in given.items()},
                "value": hex(actual),
                "trace": trace,
            }
        )
        if not variables or len(inputs) == len(nodes):
            complete = True
            break
        solver.add(z3.Or(*[terms[k] != given[k] for k in nodes]))
    response = {
        "status": ("evaluated" if target is None else "sat")
        if results
        else ("unsat" if complete else "unknown"),
        "complete": complete,
        "reason": error,
        "solutions": results,
        "width": width,
        "code": "\n".join(lines),
        "arguments": [
            {"id": k, "name": names[k], "label": v["text"], "width": v["size"] * 8} for k, v in nodes.items()
        ],
        "scope": "Selected integer expression only. Control flow, calls and memory are outside the model.",
    }
    if include_c:
        try:
            response["c_code"] = to_c(graph, key)["code"]
        except ValueError as exc:
            response["c_error"] = str(exc)
    return response
