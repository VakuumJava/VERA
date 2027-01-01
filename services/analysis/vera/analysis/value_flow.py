"""Local, width-aware facts for a single SSA definition. Never read live memory."""

import operator
import re

ARITHMETIC = {
    "INT_ADD": ("+", operator.add),
    "INT_SUB": ("-", operator.sub),
    "INT_MULT": ("*", operator.mul),
    "INT_XOR": ("^", operator.xor),
    "INT_AND": ("&", operator.and_),
    "INT_OR": ("|", operator.or_),
}
UNARY = {"INT_2COMP": ("-", operator.neg), "INT_NEGATE": ("~", operator.invert)}
SHIFT = {"INT_LEFT": "<<", "INT_RIGHT": ">>", "INT_SRIGHT": "ashr", "ROL": "rol", "ROR": "ror"}
COMPARE = {
    "INT_EQUAL": ("==", operator.eq),
    "INT_NOTEQUAL": ("!=", operator.ne),
    "INT_LESS": ("<", operator.lt),
    "INT_LESSEQUAL": ("<=", operator.le),
    "INT_SLESS": ("signed <", operator.lt),
    "INT_SLESSEQUAL": ("signed <=", operator.le),
}
LIMITS = {
    "MULTIEQUAL": (
        "merge",
        "Different paths or loop iterations reach this value. Inspect each incoming definition.",
    ),
    "LOAD": ("memory", "The value is read from memory. Its contents at this instruction are unknown."),
    "INDIRECT": ("memory", "An indirect effect may have changed this value."),
    "CALL": ("call", "The return value depends on a function call."),
    "CALLIND": ("call", "The return value depends on an indirect call."),
    "CALLOTHER": ("call", "Processor-specific behavior is outside this arithmetic model."),
    "PTRADD": ("address", "This is pointer arithmetic. The pointed-to value is unknown."),
    "PTRSUB": ("address", "This is a field address. The pointed-to value is unknown."),
}
MAX_STEPS = 128
MAX_INPUTS = 8
MAX_FACTS = 25000


class _ChainLimit(Exception):
    """Unwind to the selected root without caching failures for shallower operands."""


def parse_integer(text, width):
    """Decimal, 0x hex or 0b binary. Negative values must fit the signed range."""
    value = text.strip().lower()
    if len(value) > 68 or not re.fullmatch(r"[+-]?(?:0x[0-9a-f]+|0b[01]+|[0-9]+)", value):
        raise ValueError("Enter a decimal integer, 0x hexadecimal or 0b binary value")
    number = int(value, 0 if value.lstrip("+-").startswith(("0x", "0b")) else 10)
    if not -(1 << (width - 1)) <= number < (1 << width):
        raise ValueError(f"{text} is outside the {width}-bit range")
    return number % (1 << width)


def signed(value, width):
    return value - (1 << width) if value >> (width - 1) else value


def check_op(op):
    """Validate shapes before folding a constant or generating a solver."""
    opcode = op["opcode"]
    width = op["output"]["size"] * 8
    sizes = [v["size"] * 8 for v in op["inputs"]]
    if any(w < 1 or w > 64 for w in [width, *sizes]):
        return False
    if opcode in ARITHMETIC:
        return sizes == [width, width]
    if opcode == "LEA":
        return (
            width in (32, 64)
            and sizes == [width] * 4
            and op["inputs"][2]["constant"] in ("0x1", "0x2", "0x4", "0x8")
            and op["inputs"][3]["constant"] is not None
        )
    if opcode in UNARY or opcode in {"COPY", "CAST"}:
        return sizes == [width]
    if opcode in {"INT_ZEXT", "INT_SEXT"}:
        return len(sizes) == 1 and width > sizes[0]
    if opcode in SHIFT:
        return len(sizes) == 2 and sizes[0] == width and op["inputs"][1]["constant"] is not None
    if opcode == "SUBPIECE" and len(sizes) == 2:
        start = op["inputs"][1]["constant"]
        return start is not None and int(start, 16) * 8 + width <= sizes[0]
    if opcode == "PIECE":
        return len(sizes) == 2 and width == sum(sizes)
    if opcode in COMPARE:
        return len(sizes) == 2 and sizes[0] == sizes[1] and width == 8
    return False


def arithmetic(op, values):
    """Concrete evaluator independent of the SMT translation. Shapes are pre-checked."""
    bits = op["output"]["size"] * 8
    src = op["inputs"][0]["size"] * 8
    code = op["opcode"]
    a, b = values[0], values[1] if len(values) > 1 else None
    if code in ARITHMETIC:
        result = ARITHMETIC[code][1](a, b)
    elif code == "LEA":
        result = a + b * values[2] + values[3]
    elif code in UNARY:
        result = UNARY[code][1](a)
    elif code in {"CAST", "COPY", "INT_ZEXT"}:
        result = a
    elif code == "INT_SEXT":
        result = signed(a, src)
    elif code == "SUBPIECE":
        result = a >> (8 * b)
    elif code == "PIECE":
        result = (a << (bits - src)) | b
    elif code == "INT_LEFT":
        result = a << min(b, bits)
    elif code == "INT_RIGHT":
        result = a >> min(b, bits)
    elif code == "INT_SRIGHT":
        result = signed(a, bits) >> min(b, bits)
    elif code in {"ROL", "ROR"}:
        n = (b if code == "ROL" else -b) % bits
        result = (a << n) | (a >> (bits - n))
    elif code in COMPARE:
        if code in {"INT_SLESS", "INT_SLESSEQUAL"}:
            a, b = signed(a, src), signed(b, src)
        result = int(COMPARE[code][1](a, b))
    else:
        raise ValueError(f"Unsupported arithmetic operation {code}")
    return result & ((1 << bits) - 1)


def scaled_sum(op, operands, suffix=""):
    """Show only nonzero terms, with the displacement in signed form."""
    inputs = op["inputs"]
    terms = []
    if inputs[0]["constant"] != "0x0":
        terms.append(operands[0])
    if inputs[1]["constant"] != "0x0":
        factor = int(inputs[2]["constant"], 16)
        terms.append(operands[1] + (f" * {factor}{suffix}" if factor > 1 else ""))
    offset = signed(int(inputs[3]["constant"], 16), op["output"]["size"] * 8)
    body = " + ".join(terms) or "0" + suffix
    if offset:
        body += (" - " if offset < 0 else " + ") + hex(abs(offset)) + suffix
    return body


def format_expression(op, operands):
    """A compact expression for display. No symbol becomes executable source."""
    code = op["opcode"]
    width = op["output"]["size"] * 8
    if code in ARITHMETIC or code in COMPARE:
        table = ARITHMETIC if code in ARITHMETIC else COMPARE
        return f"({operands[0]} {table[code][0]} {operands[1]})"
    if code in UNARY:
        return f"{UNARY[code][0]}({operands[0]})"
    if code == "LEA":
        return f"({scaled_sum(op, operands)})"
    if code in {"INT_LEFT", "INT_RIGHT"}:
        return f"({operands[0]} {SHIFT[code]} {operands[1]})"
    if code == "COPY":
        return operands[0]
    if code in {"CAST", "INT_SEXT", "INT_ZEXT", "SUBPIECE"}:
        label = {"CAST": "bits", "INT_SEXT": "sext", "INT_ZEXT": "zext", "SUBPIECE": "extract"}[code]
        if code == "SUBPIECE":
            return f"{label}{width}({operands[0]}, {int(op['inputs'][1]['constant'], 16) * 8})"
        return f"{label}{width}({operands[0]})"
    return f"{SHIFT.get(code, code.lower())}({', '.join(operands)})"


def unresolved(reason, status="unknown", expression=None):
    return {"status": status, "reason": reason, "expression": expression, "value": None, "inputs": []}


class ValueGraph:
    """Index by actual SSA identity. Never infer a definition from name proximity."""

    def __init__(self, operations, parameters):
        self.nodes = {}
        self.definitions = {}
        self.parameters = {p["index"]: p for p in parameters}
        self.facts = {}
        self.active = set()
        for op in operations:
            for node in op["inputs"]:
                self.nodes[node["id"]] = node
            if node := op["output"]:
                self.nodes[node["id"]] = node
                self.definitions[node["id"]] = op

    def fact(self, key):
        if key in self.facts:
            return self.facts[key]
        if key in self.active:
            return unresolved("This value is part of a cycle.", "merge")
        if key in self.definitions and len(self.active) >= MAX_STEPS:
            raise _ChainLimit()
        self.active.add(key)
        try:
            self.facts[key] = self._describe(self.nodes[key], self.definitions.get(key))
            return self.facts[key]
        except _ChainLimit:
            if len(self.active) > 1:
                raise
            self.facts[key] = unresolved(f"The dependency chain exceeds {MAX_STEPS} steps.")
            return self.facts[key]
        finally:
            self.active.remove(key)

    def _describe(self, node, op):
        width = node["size"] * 8
        if not 1 <= width <= 64:
            return unresolved(f"Unsupported {width}-bit operand. Values up to 64 bits are supported.")
        if node["constant"] is not None:
            return {
                "status": "constant",
                "value": node["constant"],
                "expression": node["constant"],
                "inputs": [],
            }
        if not op:
            p = self.parameters.get(node.get("parameter_index"))
            if p and p["size"] == node["size"]:
                return {"status": "argument", "value": None, "expression": p["name"], "inputs": [node["id"]]}
            return unresolved("No constant, parameter or SSA definition is available for this value.")
        code = op["opcode"]
        if code in LIMITS:
            status, reason = LIMITS[code]
            label = None
            if code == "CALL" and op.get("callee"):
                label = f"{op['callee']['name']}(…)"
            return unresolved(reason, status, label)
        if not check_op(op):
            return unresolved(f"{code} with these operand widths is outside the supported integer model.")
        args = [self.fact(v["id"]) for v in op["inputs"]]
        missing = next((arg for arg in args if arg.get("reason")), None)
        terms = [(fact["expression"] or v["text"]) for fact, v in zip(args, op["inputs"])]
        expr = format_expression(op, terms)
        if len(expr) > 300:
            expr = format_expression(op, [v["text"][:60] for v in op["inputs"]])
        if missing:
            return unresolved(missing["reason"], "dependent", expr)
        keys = list(dict.fromkeys(k for arg in args for k in arg["inputs"]))
        if len(keys) > MAX_INPUTS:
            return unresolved(f"This expression requires more than {MAX_INPUTS} inputs.")
        value = None if keys else hex(arithmetic(op, [int(arg["value"], 16) for arg in args]))
        return {
            "status": "computed" if keys else "constant",
            "expression": expr,
            "value": value,
            "inputs": keys,
        }

    def plan(self, key):
        if key not in self.nodes:
            raise ValueError("Select an existing integer value in this function")
        fact = self.fact(key)
        if fact.get("reason"):
            raise ValueError(fact["reason"])
        plan, seen = {}, set()

        def include(k):
            if k in self.definitions and k not in seen:
                seen.add(k)
                if len(seen) > MAX_STEPS:
                    raise ValueError(f"Select an expression with at most {MAX_STEPS} arithmetic operations")
                step = self.definitions[k]
                for term in step["inputs"]:
                    include(term["id"])
                plan[k] = step

        include(key)
        return [self.nodes[k] for k in fact["inputs"]], list(plan.values())


def annotate_values(operations, parameters):
    if len(operations) > MAX_FACTS:
        return {}, ["Value inspection exceeds the 25,000 operation budget."]
    graph = ValueGraph(operations, parameters)
    if len(graph.nodes) > MAX_FACTS:
        return {}, ["Value inspection exceeds the 25,000 operand budget."]
    return {k: graph.fact(k) for k in graph.nodes}, []
