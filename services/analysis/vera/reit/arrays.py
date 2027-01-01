"""A single conjunction of indexed byte equalities, never the enclosing program."""

from __future__ import annotations

import re
from bisect import bisect_right
from dataclasses import dataclass

MAX_PAIRS = 256
# Skip C comments and literals without changing positions. A literal inside a
# comparison is an unsupported operand, not whitespace between two tokens.
_TRIVIA = re.compile(r"""//[^\n]*|/\*[\s\S]*?\*/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'""")
_INTEGER = re.compile(
    r"(0[xX][0-9a-fA-F]+|0[bB][01]+|0[0-7]*|[1-9][0-9]*)(?:[uU](?:ll?|LL?)?|ll?[uU]?|LL?[uU]?)?"
)
_HINT = re.compile(r"\]\s*\)*\s*(?:==|!=)\s*\(*\s*[a-zA-Z_]\w*\s*\[", re.ASCII)


def _blank(match):
    text = match[0]
    mask = re.sub(r"[^\n]", " ", text)
    return mask if text.startswith("/") else "@" + mask[1:]


@dataclass(frozen=True)
class Ref:
    name: str
    index: int
    line: int
    column: int
    end_line: int
    end_column: int


def _condition(code, line_at):
    """Locate one entire condition. Never salvage part of an OR or a failed branch."""
    candidates = []
    for match in re.finditer(r"\bif\s*\(", code):
        start = match.end()
        level = 1
        for pos in range(start, len(code)):
            if code[pos] == "(":
                level += 1
            elif code[pos] == ")":
                level -= 1
                if not level:
                    break
        if level:
            raise ValueError(
                f"Line {line_at(start)}: select the entire condition, including its closing ')'."
            )
        if _HINT.search(code, start, pos):
            tail = code[pos + 1 :].lstrip()
            if tail and tail[0] in "+-*/&|^=<>!?)]":
                raise ValueError(f"Line {line_at(start)}: unexpected operator after the array condition.")
            candidates.append((start, pos))
    for match in re.finditer(r"\breturn\b", code):
        start = match.end()
        stop = code.find(";", start)
        stop = len(code) if stop < 0 else stop
        if _HINT.search(code, start, stop):
            candidates.append((start, stop))
    if len(candidates) > 1:
        raise ValueError("Multiple array conditions found. Select one complete condition at a time.")
    if candidates:
        return candidates[0]
    return 0, len(code.rstrip().removesuffix(";"))


def _pairs(source, code, start_line):
    # Parse only the bounded comparison expression. Function bodies, includes,
    # calls, declarations and other surrounding C statements are never parsed
    # as instructions or emitted into the solver.
    from pycparser import c_ast, c_parser

    starts = [0, *(m.end() for m in re.finditer("\n", code))]

    def line_at(pos):
        return start_line + bisect_right(starts, pos) - 1

    def column_at(pos):
        # Monaco columns and textarea selection offsets count UTF-16 code units.
        begin = starts[bisect_right(starts, pos) - 1]
        return len(source[begin:pos].encode("utf-16-le")) // 2 + 1

    if re.search(r"(?m)^\s*#\s*(?:if|ifdef|ifndef|elif|else|endif|define)\b", code) or "\\\n" in source:
        raise ValueError("Select one array condition without macros, line splices or conditional directives.")
    begin, end = _condition(code, line_at)
    body = code[begin:end]
    first = line_at(begin)
    bad = re.search(r"[^a-zA-Z0-9_\s()&|!=\[\]]", body)
    if bad:
        line = line_at(begin + bad.start())
        raise ValueError(f"Line {line}: use only array equalities joined by &&. Select the whole comparison.")
    if "&&" in body and "||" in body:
        raise ValueError(
            f"Line {first}: use only array equalities joined by &&. Select the whole comparison."
        )
    if "||" in body:
        relation, connective = "!=", "||"
    elif "&&" in body:
        relation, connective = "==", "&&"
    else:
        relation, connective = None, None
    if relation and ((relation == "==" and "!=" in body) or (relation == "!=" and "==" in body)):
        raise ValueError(
            f"Line {first}: use only array equalities joined by &&. Select the whole comparison."
        )
    try:
        parser = c_parser.CParser()
        # pycparser rejects CRLF in a multi-line expression. Only normalize
        # its input so offsets still refer to the exact original selection.
        tree = parser.parse("void f(void){return\n" + body.replace("\r\n", "\n") + "\n;}")
        root = tree.ext[0].body.block_items[0].expr
    except (c_parser.ParseError, RecursionError, OverflowError):
        raise ValueError(f"Line {first}: select one complete, balanced array condition.") from None

    def ref(node):
        line = first + node.coord.line - 2 if getattr(node, "coord", None) else first
        if not (
            isinstance(node, c_ast.ArrayRef)
            and isinstance(node.name, c_ast.ID)
            and isinstance(node.subscript, c_ast.Constant)
            and len(node.name.name) <= 128
        ):
            raise ValueError(f"Line {line}: expected a byte array with a constant index, such as data[0x11].")
        token = node.subscript.value
        literal = _INTEGER.fullmatch(token)
        if not literal or len(token) > 32:
            raise ValueError(f"Line {line}: use a constant integer index.")
        digits = literal[1]
        base = 8 if re.fullmatch("0[0-7]+", digits) else 0
        index = int(digits, base)
        if index >= MAX_PAIRS:
            raise ValueError(f"Line {line}: array indices must be between 0 and {MAX_PAIRS - 1}.")
        coord = node.name.coord
        line = first + coord.line - 2
        pos = (begin if coord.line == 2 else starts[line - start_line]) + coord.column - 1
        finish = code.index("]", pos, end) + 1
        return Ref(node.name.name, index, line, column_at(pos), line_at(finish), column_at(finish))

    # The parse tree for a long conjunction is left-deep.
    stack, pairs = [root], []
    if relation is None:
        if not isinstance(root, c_ast.BinaryOp) or root.op not in ("==", "!="):
            raise ValueError(f"Line {first}: every term must be an array equality joined with &&.")
        relation = root.op
    while stack:
        part = stack.pop()
        if connective and isinstance(part, c_ast.BinaryOp) and part.op == connective:
            stack.extend((part.right, part.left))
        elif isinstance(part, c_ast.BinaryOp) and part.op == relation:
            pairs.append((ref(part.left), ref(part.right)))
        else:
            raise ValueError(f"Line {first}: every term must be an array equality joined with &&.")
        if len(pairs) + len(stack) > MAX_PAIRS:
            raise ValueError(f"Select at most {MAX_PAIRS} byte comparisons.")
    return pairs


def _solver(order):
    # Only validated small integers can appear inside this template.
    return f"""# VERA REIT | byte permutation, one hexadecimal buffer on stdin
import sys

ORDER = {tuple(order)!r}


def restore(data):
    if not data:
        raise ValueError("Missing reference bytes. ORDER only gives the byte positions")
    if len(data) != len(ORDER):
        raise ValueError(f"Expected {{len(ORDER)}} bytes, got {{len(data)}}")
    return bytes(data[j] for j in ORDER)


if __name__ == "__main__":
    size = len(ORDER)
    unit = "byte" if size == 1 else "bytes"
    hint = f"Enter {{size}} {{unit}} ({{2 * size}} hex digits) in Solver Input or on stdin."
    try:
        data = bytes.fromhex(sys.stdin.read())
    except ValueError:
        raise SystemExit("Invalid hex. " + hint) from None
    try:
        print(restore(data).hex())
    except ValueError as error:
        raise SystemExit(f"{{error}}. {{hint}}") from None
"""


def permutation(source, start_line, swap=False):
    """Return a symbolic byte map or None when this is not an indexed comparison."""
    if "[" not in source or ("==" not in source and "!=" not in source):
        return None
    code = _TRIVIA.sub(_blank, source)
    if not _HINT.search(code):
        return None
    if "/*" in code or "'" in code or '"' in code:
        raise ValueError("Select the condition without incomplete comments or string literals.")
    pairs = _pairs(source, code, start_line)
    names = [x.name for x in pairs[0]]
    if names[0] == names[1]:
        raise ValueError("Select comparisons between two different arrays.")
    if swap:
        names.reverse()
    mapping, seen = {}, set()
    for left, right in pairs:
        dest, src = (left, right) if left.name == names[0] else (right, left)
        if [dest.name, src.name] != names:
            raise ValueError(f"Line {left.line}: all comparisons must use the same two arrays.")
        if dest.index in mapping or src.index in seen:
            duplicate = dest if dest.index in mapping else src
            raise ValueError(
                f"Line {left.line}: {duplicate.name}[{duplicate.index}] occurs twice. "
                "A permutation must use each index once."
            )
        seen.add(src.index)
        mapping[dest.index] = (dest, src, left, right)
    for name, indexes in zip(names, (mapping, seen)):
        for i in range(len(pairs)):
            if i not in indexes:
                raise ValueError(f"Missing {name}[{i}]. Select a complete permutation starting at index 0.")
    order, trace = [], []
    for i in range(len(pairs)):
        dest, src, left, right = mapping[i]
        order.append(src.index)
        trace.append(
            {
                "line": left.line,
                "column": left.column,
                "end_line": right.end_line,
                "end_column": right.end_column,
                "source_line": src.line,
                "source_column": src.column,
                "input_line": dest.line,
                "input_column": dest.column,
                "address": None,
                "forward": f"{left.name}[{left.index}] == {right.name}[{right.index}]",
                "inverse": f"{dest.name}[{i}] ← {src.name}[{src.index}]",
                "before": None,
                "after": None,
            }
        )
    return {
        "permutation": {"order": order},
        "input_name": names[0],
        "output_name": names[1],
        "width": None,
        "trace": trace,
        "requires_key": False,
        "verified": False,
        "value": None,
        "target": None,
        "code": _solver(order),
    }


def apply_bytes(plan, data):
    """Check each equality and reconstruct the supplied array from the result."""
    order = plan["permutation"]["order"]
    if len(data) != len(order):
        raise ValueError(f"Expected {len(order)} bytes for {plan['output_name']}, got {len(data)}.")
    recovered = bytes(data[j] for j in order)
    replay = bytearray(len(order))
    for i, j in enumerate(order):
        replay[j] = recovered[i]
        step = plan["trace"][i]
        step["before"] = f"{data[j]:02x}"
        step["after"] = f"{recovered[i]:02x}"
    if replay != data:
        raise ValueError("The byte mapping did not reproduce the supplied array.")
    plan.update(target=data.hex(), value=recovered.hex(), verified=True)
    return plan
