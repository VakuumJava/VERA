"""Read selected arithmetic, never execute the source or import its modules."""

from __future__ import annotations

import ast
import operator
import re
from typing import NamedTuple

from vera.analysis.assembly import translate

MAX_STEPS = 64


class Step(NamedTuple):
    op: str
    value: int | str | None
    line: int
    address: str | None = None


class Chain(NamedTuple):
    start: str
    end: str
    width: int | None
    steps: list[Step]


OPS = {ast.Add: "add", ast.Sub: "sub", ast.BitXor: "xor", ast.Mult: "mul"}
CONSTANT_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.BitXor: operator.xor,
    ast.BitAnd: operator.and_,
    ast.BitOr: operator.or_,
    ast.LShift: operator.lshift,
    ast.RShift: operator.rshift,
}
BYTE_OPS = {"xor_bytes": "xor", "add8": "add", "sub8": "sub", "rol8": "rol", "ror8": "ror"}
BYTE_CALLS = {"b64encode": "base64", "hexlify": "hex", "reverse": "reverse"}
REG_OPS = {
    "INT_ADD": "add",
    "INT_SUB": "sub",
    "INT_XOR": "xor",
    "INT_MULT": "mul",
    "ROL": "rol",
    "ROR": "ror",
    "INT_NEGATE": "not",
    "INT_2COMP": "neg",
}


def check(chain):
    if not chain.steps:
        raise ValueError("Select at least one operation on an input. Start after its initial assignment.")
    if len(chain.steps) > MAX_STEPS:
        raise ValueError(f"Select at most {MAX_STEPS} reversible steps.")
    for step in chain.steps:
        if step.op == "mul" and step.value % 2 == 0:
            raise ValueError(f"Line {step.line}: multiplying by an even number loses bits at this width.")
    return chain


def assembly(source, start_line, architecture):
    try:
        listing = translate(source, architecture)
    except ValueError as error:
        raise ValueError(
            re.sub(r"Line (\d+)", lambda m: f"Line {int(m[1]) + start_line - 1}", str(error))
        ) from error
    inputs = listing["parameters"]
    if len(inputs) != 1:
        raise ValueError("Select a register chain with one incoming value. Leave its initialization out.")
    start = inputs[0]["name"]
    active = "input:" + start
    steps = []
    for op in listing["operations"]:
        line = start_line + op["line"] - 1
        operands = op["inputs"]
        variable = [o for o in operands if o["constant"] is None]
        if len(variable) != 1 or variable[0]["id"] != active:
            raise ValueError(f"Line {line}: each instruction must transform the preceding value.")
        active = op["output"]["id"]
        if op["opcode"] == "COPY":
            continue
        code = REG_OPS.get(op["opcode"])
        if code is None:
            raise ValueError(f"Line {line}: instruction can lose information or change width.")
        value = None
        if len(operands) > 1:
            if operands[0]["constant"] is not None:
                if code == "sub":
                    code = "rsub"
                elif code not in ("xor", "add", "mul"):
                    raise ValueError(f"Line {line}: variable shift counts are unsupported.")
            value = next(int(o["constant"], 16) for o in operands if o["constant"] is not None)
        steps.append(Step(code, value, line, op["address"]))
    if active != listing["output"]["id"]:
        raise ValueError("The return register is not the last assignment in this selection.")
    return check(Chain(start, listing["listing"][-1]["register"], listing["width"], steps))


def normalize(source, width, start_line, language):
    """Allow C-style delimiters and unsigned declarations in the expression subset."""
    lines = []
    for number, raw in enumerate(source.split("\n"), start_line):
        line = raw.strip()
        if line.startswith("//"):
            line = ""
        if (
            re.match(r"#\s*(?:define|include|if|ifdef|ifndef|else|elif|endif|undef|pragma|error)\b", line)
            and language != "python"
        ):
            raise ValueError(f"Line {number}: select the active operations without preprocessor directives.")
        line = re.sub(r";\s*//.*$", ";", line)
        if language == "lua":
            if "--[[" in line or "#" in line or "^" in line.split("--", 1)[0]:
                raise ValueError(f"Line {number}: Lua XOR uses ~. Exponentiation and length are unsupported.")
            line = line.split("--", 1)[0].strip()
            line = re.sub(r"(?<=[\w)])\s*~(?![=])", " ^ ", line)
        elif language in (None, "python"):
            line = line.split("#", 1)[0]
        elif "#" in line:
            raise ValueError(f"Line {number}: unsupported directive or operator.")
        if language == "rust":
            line = line.replace("vera::", "vera.")
            line = re.sub(r"(?<![\w!])!(?!=)", "~", line)
        if language in ("javascript", "java"):
            line = line.replace(">>>", ">>")
        if re.search(r"\+\+|--|['`\"\\]|/\*|\*/|//", line):
            raise ValueError(f"Line {number}: select one chain of arithmetic or byte operations.")
        sizes = {int(size) for size in re.findall(r"\buint(8|16|32|64)_t\b", line)}
        if sizes and sizes != {width}:
            raise ValueError(
                f"Line {number}: select the matching unsigned width. Mixed widths are unsupported."
            )
        if width:
            line = re.sub(r"(^|;)\s*(?:const\s+)?uint(?:8|16|32|64)_t\s+", r"\1", line)
            line = re.sub(r"\(\s*uint(?:8|16|32|64)_t\s*\)\s*", "", line)
            line = re.sub(r"(?i)\b(0x[0-9a-f]+|0b[01]+|\d+)(?:u(?:ll?)?|llu?)\b", r"\1", line)
        lines.append(line)
    return "\n".join(lines)


class Parser:
    def __init__(self, width, start_line, language=None):
        self.width = width
        self.language = language
        self.start_line = start_line
        self.current = self.start = None
        self.constants = {}
        self.steps = []

    def fail(self, node, message):
        raise ValueError(f"Line {self.start_line + node.lineno - 1}: {message}")

    def constant(self, node):
        if isinstance(node, ast.Name):
            return self.constants.get(node.id)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            value = self.constant(node.operand)
            if value is not None:
                return -value if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.Constant) and type(node.value) is int:
            if node.value.bit_length() > 64:
                self.fail(node, "integer literals must fit in 64 bits.")
            return node.value
        if isinstance(node, ast.BinOp) and (fn := CONSTANT_OPS.get(type(node.op))):
            left = self.constant(node.left)
            if left is None or (right := self.constant(node.right)) is None:
                return None
            if isinstance(node.op, (ast.LShift, ast.RShift)) and (left < 0 or not 0 <= right <= 64):
                self.fail(node, "use a non-negative literal and a constant shift between 0 and 64.")
            value = fn(left, right)
            # Allow 1 << 64 when forming a 64-bit mask, with no unbounded
            # multiplication or shifts in a user-controlled constant.
            if abs(value) > 1 << 64:
                self.fail(node, "constant expression exceeds the supported word size.")
            return value
        return None

    def add(self, node, op, value=None):
        if value is not None and value != "key":
            if op in ("rol", "ror"):
                value %= self.width or 8
            else:
                value %= 1 << (self.width or 8)
        self.steps.append(Step(op, value, self.start_line + node.lineno - 1))

    def rotation(self, node):
        # Recognize the usual unsigned (x << k) | (x >> (w-k)) idiom only
        # for the same identifier on both sides and complementary counts.
        a, b = node.left, node.right
        if not (isinstance(a, ast.BinOp) and isinstance(b, ast.BinOp)):
            return False
        if isinstance(a.op, ast.RShift):
            a, b = b, a
        if not (isinstance(a.op, ast.LShift) and isinstance(b.op, ast.RShift)):
            return False
        if not (isinstance(a.left, ast.Name) and isinstance(b.left, ast.Name) and a.left.id == b.left.id):
            return False
        p, q = self.constant(a.right), self.constant(b.right)
        if p is None or q is None or min(p, q) <= 0 or p + q != self.width:
            return False
        self.expression(a.left)
        self.add(node, "rol", p)
        return True

    def binary(self, node):
        op = OPS.get(type(node.op))
        if not op:
            if isinstance(node.op, ast.BitOr) and self.rotation(node):
                return
            if isinstance(node.op, ast.BitAnd):
                mask = (1 << self.width) - 1
                if self.constant(node.right) == mask:
                    self.expression(node.left)
                    return
                if self.constant(node.left) == mask:
                    self.expression(node.right)
                    return
            if isinstance(node.op, ast.Mod) and self.constant(node.right) == 1 << self.width:
                self.expression(node.left)
                return
            self.fail(node, "this operation can discard bits. Use an invertible step or a full-width mask.")
        operand, number = node.left, self.constant(node.right)
        if number is None:
            operand, number = node.right, self.constant(node.left)
            if number is None:
                self.fail(node, "expected one variable and a known integer constant.")
            if op == "sub":
                op = "rsub"
        self.expression(operand)
        self.add(node, op, number)

    def byte_expression(self, node, item):
        """Check Python's bytes() range contract, without evaluating the expression."""
        if isinstance(node, ast.Name) and node.id == item:
            return True
        if (value := self.constant(node)) is not None:
            return 0 <= value <= 255
        if isinstance(node, ast.BinOp):
            if isinstance(node.op, ast.BitAnd):
                return self.constant(node.right) == 255 or self.constant(node.left) == 255
            if isinstance(node.op, ast.Mod):
                return self.constant(node.right) == 256
            if isinstance(node.op, ast.BitXor):
                return self.byte_expression(node.left, item) and self.byte_expression(node.right, item)
        if isinstance(node, ast.Call):
            # Only the fixed-width VERA word rotation helpers have this contract.
            func = node.func
            return (isinstance(func, ast.Name) and func.id in ("rol", "ror")) or (
                isinstance(func, ast.Attribute) and func.attr in ("rol", "ror")
            )
        return False

    def byte_sequence(self, node):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "reversed"
            and len(node.args) == 1
            and not node.keywords
        ):
            self.expression(node.args[0])
            self.add(node, "reverse")
            return
        if not isinstance(node, (ast.GeneratorExp, ast.ListComp)) or len(node.generators) != 1:
            self.fail(node, "expected one byte expression, for example bytes(b ^ 5 for b in data).")
        gen = node.generators[0]
        if gen.is_async or gen.ifs or not isinstance(gen.target, ast.Name):
            self.fail(node, "filtering or skipping bytes loses information.")
        self.expression(gen.iter)
        item = gen.target.id
        body = Parser(8, self.start_line, self.language)
        body.constants = {k: v for k, v in self.constants.items() if k != item}
        body.expression(node.elt)
        if body.start != item:
            self.fail(node, "the expression must transform the iteration variable.")
        if not body.byte_expression(node.elt, item):
            self.fail(node, "use a final & 0xff to guarantee that every result fits in a byte.")
        self.steps.extend(body.steps)

    def call(self, node):
        name = None
        if (
            self.language == "rust"
            and self.width
            and isinstance(node.func, ast.Attribute)
            and not node.keywords
        ):
            method = {
                "wrapping_add": "add",
                "wrapping_sub": "sub",
                "wrapping_mul": "mul",
                "rotate_left": "rol",
                "rotate_right": "ror",
            }.get(node.func.attr)
            if method and len(node.args) == 1:
                n = self.constant(node.args[0])
                if n is None or n < 0 or n >= 1 << (32 if method in ("rol", "ror") else self.width):
                    self.fail(node, "use an unsigned constant that fits the Rust operation.")
                self.expression(node.func.value)
                self.add(node, method, n)
                return
            if node.func.attr in ("swap_bytes", "wrapping_neg") and not node.args:
                self.expression(node.func.value)
                self.add(node, "bswap" if node.func.attr == "swap_bytes" else "neg")
                return
        if isinstance(node.func, ast.Name):
            name = node.func.id
        elif isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
            module, attr = node.func.value.id, node.func.attr
            if (module, attr) in {("base64", "b64encode"), ("binascii", "hexlify")} or (
                module == "vera" and attr in {*BYTE_OPS, "rol", "ror", "aes_gcm_encrypt"}
            ):
                name = attr
        if not name or not node.args or node.keywords or name in self.constants or name == self.current:
            self.fail(node, "unsupported call. Use a listed operation with positional arguments.")
        data, *args = node.args
        if self.width:
            if name in ("bswap", "byteswap") and not args:
                self.expression(data)
                self.add(node, "bswap")
                return
            op = {"rol": "rol", "ror": "ror", "rotl": "rol", "rotr": "ror"}.get(name)
            if self.width == 8 and len(args) == 1 and name in ("rol8", "ror8"):
                op = name[:3]
            if not op or len(args) not in (1, 2):
                self.fail(node, "use rol, ror or bswap for an unsigned word.")
            if len(args) == 2 and self.constant(args[1]) != self.width:
                self.fail(node, "rotation width must match the selected word width.")
        else:
            if name in ("bytes", "bytearray") and not args:
                self.byte_sequence(data)
                return
            if name in BYTE_CALLS and not args:
                self.expression(data)
                self.add(node, BYTE_CALLS[name])
                return
            if (
                name in ("xor_bytes", "aes_gcm_encrypt")
                and len(args) == 1
                and isinstance(args[0], ast.Name)
                and args[0].id == "key"
                and "key" not in self.constants
            ):
                self.expression(data)
                self.add(node, "aes_gcm" if name == "aes_gcm_encrypt" else "xor", "key")
                return
            op = BYTE_OPS.get(name)
            if not op or len(args) != 1:
                self.fail(node, "use a byte helper with a known constant or aes_gcm_encrypt(data, key).")
        number = self.constant(args[0])
        if number is None:
            self.fail(node, "expected a known integer. Include the constant assignment in the selection.")
        if name == "xor_bytes" and not 0 <= number <= 255:
            self.fail(node, "a byte mask must be between 0 and 255.")
        self.expression(data)
        self.add(node, op, number)

    def expression(self, node):
        if isinstance(node, ast.Name):
            if node.id in self.constants or (not self.width and node.id == "key"):
                self.fail(node, "select the operations after the initial value is set.")
            if self.current is None:
                self.current = self.start = node.id
            elif self.current != node.id:
                self.fail(node, f"expected the preceding value {self.current}. Select one continuous chain.")
        elif isinstance(node, ast.Call):
            self.call(node)
        elif self.width and isinstance(node, ast.BinOp):
            self.binary(node)
        elif self.width and isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.Invert, ast.USub)):
            self.expression(node.operand)
            self.add(node, "not" if isinstance(node.op, ast.Invert) else "neg")
        elif (
            not self.width
            and isinstance(node, ast.Subscript)
            and isinstance(node.slice, ast.Slice)
            and node.slice.lower is node.slice.upper is None
            and self.constant(node.slice.step) == -1
        ):
            self.expression(node.value)
            self.add(node, "reverse")
        else:
            self.fail(node, "unsupported expression. Select one reversible chain and leave control flow out.")

    def parse(self, source):
        try:
            tree = ast.parse(normalize(source, self.width, self.start_line, self.language))
            if sum(1 for _ in ast.walk(tree)) > 1200:
                raise ValueError("Select a smaller expression.")
            for i, stmt in enumerate(tree.body):
                if (
                    isinstance(stmt, ast.Assign)
                    and len(stmt.targets) == 1
                    and isinstance(stmt.targets[0], ast.Name)
                ):
                    dest = stmt.targets[0].id
                    literal = self.constant(stmt.value)
                    if literal is not None:
                        if dest == self.current:
                            self.fail(stmt, "a constant overwrite discards the previous value.")
                        self.constants[dest] = literal
                        continue
                    if dest in self.constants or (not self.width and dest == "key"):
                        self.fail(stmt, "a constant or key cannot be used as the output.")
                    self.expression(stmt.value)
                    self.current = dest
                elif self.width and isinstance(stmt, ast.AugAssign) and isinstance(stmt.target, ast.Name):
                    if stmt.target.id in self.constants:
                        self.fail(stmt, "start after initialization. The input must be a variable.")
                    self.binary(ast.copy_location(ast.BinOp(stmt.target, stmt.op, stmt.value), stmt))
                elif isinstance(stmt, (ast.Expr, ast.Return)) and stmt.value and i == len(tree.body) - 1:
                    self.expression(stmt.value)
                else:
                    self.fail(
                        stmt, "select just the arithmetic or byte assignments, without imports or loops."
                    )
        except SyntaxError as exc:
            raise ValueError(
                f"Line {self.start_line + (exc.lineno or 1) - 1}: incomplete or unsupported syntax."
            ) from None
        except RecursionError:
            raise ValueError("Select a shorter, less deeply nested expression.") from None
        return check(Chain(self.start, self.current, self.width, self.steps))


def validate_source(source):
    if len(source) > 8192 or source.count("\n") >= 256:
        raise ValueError("Select up to 8192 characters and 256 lines.")


def parse(source, mode, width, start_line, architecture, language=None):
    validate_source(source)
    if mode == "assembly":
        return assembly(source, start_line, architecture)
    if language == "javascript" and mode == "integer" and width == 64:
        raise ValueError("JavaScript number bit operations use at most 32 bits. Select a shorter word.")
    return Parser(width if mode == "integer" else None, start_line, language).parse(source)
