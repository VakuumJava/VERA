"""Integer expressions put together from the operations of a function."""

from typing import NamedTuple

MAX_COST = 96

UNARY = {"INT_NEGATE": "not", "INT_2COMP": "neg"}
ARITHMETIC = {
    "INT_ADD": "add",
    "INT_SUB": "sub",
    "INT_MULT": "mul",
    "INT_XOR": "xor",
    "INT_AND": "and",
    "INT_OR": "or",
}
SHIFT = {"INT_LEFT": "shl", "INT_RIGHT": "lshr", "INT_SRIGHT": "ashr"}
EXTEND = {"INT_ZEXT": "zext", "INT_SEXT": "sext"}
COMPARE = {
    "INT_EQUAL": "eq",
    "INT_NOTEQUAL": "ne",
    "INT_LESS": "ult",
    "INT_LESSEQUAL": "ule",
    "INT_SLESS": "slt",
    "INT_SLESSEQUAL": "sle",
    "INT_GREATER": "ugt",
    "INT_GREATEREQUAL": "uge",
    "INT_SGREATER": "sgt",
    "INT_SGREATEREQUAL": "sge",
}
OPERANDS = {
    **dict.fromkeys(["COPY", "CAST", *UNARY, *EXTEND], 1),
    **dict.fromkeys(["SUBPIECE", "PIECE", *ARITHMETIC, *SHIFT, *COMPARE], 2),
    "LEA": 4,
}

# How each kind is written and how tightly it binds. ``<u`` compares without a sign, ``>>s`` keeps it.
SYMBOL = {
    **{
        "eq": ("==", 0),
        "ne": ("!=", 0),
        "slt": ("<", 0),
        "sle": ("<=", 0),
        "sgt": (">", 0),
        "sge": (">=", 0),
    },
    **{"ult": ("<u", 0), "ule": ("<=u", 0), "ugt": (">u", 0), "uge": (">=u", 0)},
    **{"or": ("|", 1), "xor": ("^", 2), "and": ("&", 3)},
    **{"shl": ("<<", 4), "lshr": (">>", 4), "ashr": (">>s", 4)},
    **{"add": ("+", 5), "sub": ("-", 5), "mul": ("*", 6)},
}
TIGHT = 7


class Expr(NamedTuple):
    kind: str
    width: int  # bits of the result
    args: tuple["Expr", ...] = ()
    value: int | str | None = None  # of a constant, the id of a variable, the first bit of an extract
    label: str = ""  # what the reader calls the variable


def constant(value, width):
    return Expr("const", width, value=value & ((1 << width) - 1))


def cost(expr):
    return 1 + sum(map(cost, expr.args))


def render(expr, outer=0):
    """The expression as text. ``outer`` says how tightly the surrounding operator binds."""
    if expr.kind == "var":
        return expr.label
    if expr.kind == "const":
        return hex(expr.value) if expr.value else "0"
    if expr.kind in ("not", "neg"):
        return ("~" if expr.kind == "not" else "-") + render(expr.args[0], TIGHT)
    if expr.kind == "extract":
        return f"{render(expr.args[0], TIGHT)}[{expr.value + expr.width - 1}:{expr.value}]"
    if expr.kind in ("zext", "sext"):
        return f"{expr.kind}{expr.width}({render(expr.args[0])})"
    if expr.kind == "concat":
        return f"concat({', '.join(map(render, expr.args))})"
    symbol, binds = SYMBOL[expr.kind]
    compares = expr.kind in COMPARE.values()
    left = render(expr.args[0], TIGHT if compares else binds)
    # a - (b - c) needs its brackets, a + (b + c) does not.
    ordered = compares or expr.kind == "sub" or expr.kind in SHIFT.values()
    right = render(expr.args[1], TIGHT if compares else binds + ordered)
    text = f"{left} {symbol} {right}"
    return f"({text})" if binds < outer else text


def integer(text):
    """Constants arrive as hexadecimal text."""
    try:
        return text if isinstance(text, int) else int(str(text), 16)
    except ValueError:
        return None


def bits(operand):
    return max(1, int(operand.get("size") or 1)) * 8


def definitions(operations):
    """The operation that produces each value. A value with two producers has none."""
    result = {}
    for operation in operations:
        if output := operation.get("output"):
            result[output["id"]] = None if output["id"] in result else operation
    return {value: operation for value, operation in result.items() if operation}


class Reader:
    """Follows a value through its definitions. Where that is impossible, the value becomes a variable."""

    def __init__(self, known):
        self.known = known
        self.finished = {}

    def operand(self, operand, visiting=frozenset()):
        width = bits(operand)
        if operand.get("constant") is not None:
            value = integer(operand["constant"])
            return None if value is None else constant(value, width)
        name = operand.get("id")
        if name in self.known and name not in visiting:
            expr = self.result(self.known[name], visiting)
            if expr and expr.width == width:
                return expr
        label = operand.get("text") or name or "?"
        return Expr("var", width, value=name or label, label=label)

    def result(self, operation, visiting=frozenset()):
        output = operation.get("output")
        if not output:
            return None
        name = output["id"]
        if name not in self.finished:
            expr = self._read(operation, visiting | {name})
            self.finished[name] = expr if expr and cost(expr) <= MAX_COST else None
        return self.finished[name]

    def _read(self, operation, visiting):
        code, width = operation.get("opcode"), bits(operation["output"])
        inputs = operation.get("inputs") or []
        if len(inputs) != OPERANDS.get(code):
            return None
        args = tuple(self.operand(item, visiting) for item in inputs)
        if any(arg is None for arg in args):
            return None
        first, last = args[0], args[-1]
        if code == "SUBPIECE":
            if last.kind != "const" or last.value * 8 + width > first.width:
                return None
            return Expr("extract", width, (first,), last.value * 8)
        if code == "PIECE":
            return Expr("concat", width, args) if first.width + last.width == width else None
        if code in COMPARE:
            return Expr(COMPARE[code], width, args) if first.width == last.width else None
        if code in EXTEND:
            return Expr(EXTEND[code], width, args) if first.width < width else None
        if first.width != width:
            return None
        if code in ("COPY", "CAST"):
            return first
        if code in UNARY:
            return Expr(UNARY[code], width, args)
        if code in SHIFT:
            return Expr(SHIFT[code], width, args)
        if code == "LEA":
            return self._address(args, width)
        return Expr(ARITHMETIC[code], width, args) if last.width == width else None

    def _address(self, args, width):
        base, index, scale, offset = args
        if index.width != width or scale.kind != "const" or offset.kind != "const":
            return None
        scaled = Expr("mul", width, (index, constant(scale.value, width)))
        added = Expr("add", width, (base, scaled))
        return Expr("add", width, (added, constant(offset.value, width)))
