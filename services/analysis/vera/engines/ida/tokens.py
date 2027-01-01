"""The words of a C listing, each tied to the instruction, operation and value it shows."""

import re
from collections import defaultdict

import ida_hexrays
import ida_lines

from vera.engines.ida import database
from vera.engines.ida.microcode import type_text
from vera.engines.ida.vocabulary import C_KEYWORDS, C_TYPES

_TOKEN = re.compile(
    r"""
      (?P<comment>//.*)
    | (?P<text>"(?:\\.?|[^"\\])*"? | '(?:\\.?|[^'\\])*'?)
    | (?P<number>0[xX][0-9a-fA-F]+[uUlL]*|[0-9]+[uUlL]*)
    | (?P<word>[A-Za-z_][A-Za-z0-9_]*)
    | (?P<syntax>>>=|<<=|\.\.\.|->|[=!<>]=|&&|\|\||<<|>>|\+\+|--|[-+*/%&|^]=|::|\S)
    """,
    re.X,
)
_CONVENTION = re.compile(r"\b(__cdecl|__fastcall|__stdcall|__thiscall)\b")
_DECLARATION = re.compile(
    r"^\s*(?:(?:unsigned|signed|const|volatile|static|struct|enum|union|long|short)\s+)*"
    r"[A-Za-z_]\w*[\s*]+(?:\*\s*)*[A-Za-z_]\w*\s*(?:\[[^\]]*\]\s*)?;"
)
_MEMORY = re.compile(r"\(ram,\s*(0x[0-9a-fA-F]+),\s*\d+\)")

# COLOR_ADDR, then the number of a syntax tree item as 16 hexadecimal digits.
_ANCHOR = re.compile("\x01[(]([0-9A-F]{16})")
# These bits mark variables, argument separators and block comments instead of items.
_NOT_AN_ITEM = 0xE0000000


def tokenize(program, listing, lines, func, operations):
    linker = _Linker(program, listing, func, operations)
    points = syntax_points(listing)
    return [token for y, text in enumerate(lines) for token in linker.line(y + 1, text, points.get(y, []))]


def syntax_points(listing):
    """For each line, the positions of syntax tree items with an instruction address.

    The anchor tags in the text give the same coordinates as ``find_item_coords``.
    That call scans the whole text for every item and takes minutes on large functions.
    """
    first, last = {}, {}
    for y, line in enumerate(listing.get_pseudocode()):
        parts = _ANCHOR.split(line.line)
        # A label owns its whole line. The statement starts on the next one.
        if y < listing.hdrlines or any(part.endswith("\x01 ") for part in parts[:-1:2]):
            continue
        x, found = len(ida_lines.tag_remove(parts[0])), []
        for anchor, text in zip(parts[1::2], parts[2::2]):
            found.append((int(anchor, 16), x))
            x += len(ida_lines.tag_remove(text))
        if not x:
            continue
        for item, at in found:
            if not item & _NOT_AN_ITEM:
                first.setdefault(item, (at, y))
                last[item] = (at, y)
    points, items = defaultdict(list), listing.treeitems
    for index in sorted(first):
        if index >= len(items):
            break
        item = items[index]
        if item.op == ida_hexrays.cit_do:
            # Hex-Rays places a do-while loop at its closing condition.
            body = item.cinsn.cdo.body.index
            first[index] = (0, last[index][1])
            if body in last:
                first[body] = last[body]
        x, y = first[index]
        if item.ea not in (0, database.BADADDR):
            points[y].append((x, not item.is_expr(), item.ea))
    return points


def _is_write(before, after):
    return (after.startswith("=") and not after.startswith("==")) or (
        before.endswith(("++", "--")) or after.startswith(("++", "--"))
    )


def _single(find, *places):
    """The first group of operations with exactly one match, or None."""
    for operations in places:
        matches = [(op, found) for op in operations if (found := find(op))]
        if len(matches) == 1:
            return matches[0]
    return None


class _Linker:
    def __init__(self, program, listing, func, operations):
        self.function_name = program.name(func)
        self.variables = {}
        for index, variable in enumerate(listing.lvars):
            if variable.name:
                details = {
                    "symbol_id": str(index),
                    "data_type": type_text(variable),
                    "size": variable.width,
                }
                self.variables.setdefault(variable.name, details)
        self.at, self.producers = defaultdict(list), {}
        for op in operations:
            self.at[int(op["address"], 16)].append(op)
            if op["output"]:
                self.producers[op["output"]["id"]] = op
        self.globals = {}
        for operand in {
            i["id"]: i for op in operations for i in op["inputs"] if i["space"] == "ram"
        }.values():
            match = _MEMORY.fullmatch(operand["text"])
            if match and database.function_at(address := int(match[1], 16)) is None:
                self.globals[operand["id"]] = program.data_name(address)
        self.global_names = set(self.globals.values()) - {""}

    def line(self, number, text, points):
        # Editors count columns in UTF-16 units. Most lines are plain ASCII.
        def column(at):
            return 1 + (at if text.isascii() else len(text[:at].encode("utf-16-le")) // 2)

        declares = "=" not in text.split("//", 1)[0] and bool(
            _CONVENTION.search(text) or _DECLARATION.match(text)
        )
        nearby = {op["id"]: op for ea in sorted({p[2] for p in points}) for op in self.at.get(ea, ())}
        for match in _TOKEN.finditer(text):
            word, start, end = match[0], match.start(), match.end()
            before, after = text[:start].rstrip(), text[end:].lstrip()
            token = {
                "line": number,
                "column": column(start),
                "end_column": column(end),
                "text": word,
                "address": None,
                "operation_id": None,
                "kind": self._kind(match, after),
            }
            if token["kind"] == "variable":
                self._describe(token, declares, before, after)
            elif token["kind"] == "literal":
                token["symbol_id"] = None
            if token["kind"] != "comment" and token.get("role") != "declaration":
                self._link(token, start, points, nearby.values())
            yield token

    def _kind(self, match, after):
        if match.lastgroup != "word":
            return {"text": "literal", "number": "literal"}.get(match.lastgroup, match.lastgroup)
        word = match[0]
        if word in C_KEYWORDS:
            return "keyword"
        if word in C_TYPES or word.endswith("_t"):
            return "type"
        if word == self.function_name or after.startswith("("):
            return "function"
        return "variable" if word in self.variables or word in self.global_names else "syntax"

    def _describe(self, token, declares, before, after):
        details = self.variables.get(token["text"])
        token.update(details or {"symbol_id": None})
        if details and declares and after.startswith((";", ",", ")", "[", "]")):
            token["role"] = "declaration"
        else:
            token["role"] = "write" if _is_write(before, after) else "read"

    def _link(self, token, start, points, nearby):
        """Add the address, the operation and, where only one fits, the exact value."""
        here = []
        if points:
            ea = min(points, key=lambda p: (abs(p[0] - start), p[1], p[0]))[2]
            token["address"], here = hex(ea), self.at.get(ea, [])
        if here:
            token["operation_id"] = here[-1]["id"]
        word, kind = token["text"], token["kind"]
        if kind == "function":
            found = _single(
                lambda op: (op["callee"] or {}).get("name") == word and op["opcode"] == "CALL", nearby
            )
            if found:
                token.update(operation_id=found[0]["id"], address=found[0]["address"])
        elif kind == "variable" and token["symbol_id"] is None:
            found = _single(lambda op: self._global(op, word), here, nearby)
            if found:
                op, operand = found
                token.update(operation_id=op["id"], value_id=operand["id"], size=operand["size"])
        elif kind == "variable":
            found = _single(lambda op: self._variable(op, token), here, nearby)
            if found:
                token.update(operation_id=found[0]["id"], value_id=found[1])
            elif here and (value := self._condition(here[-1], token)):
                token["value_id"] = value
        elif kind == "literal" and word[0].isdigit():
            number = int(word.rstrip("uUlL"), 0) if not re.fullmatch(r"0\d+", word) else None
            found = number is not None and _single(lambda op: self._literal(op, number), here, nearby)
            if found:
                token.update(operation_id=found[0]["id"], value_id=found[1])

    def _global(self, op, name):
        return next((i for i in op["inputs"] if self.globals.get(i["id"]) == name), None)

    def _variable(self, op, token):
        if token["role"] == "write":
            output = op["output"]
            return output["id"] if output and output["symbol_id"] == token["symbol_id"] else None
        found = {
            i["id"]
            for i in op["inputs"]
            if i["symbol_id"] == token["symbol_id"] and i["text"] == token["text"]
        }
        return found.pop() if len(found) == 1 else None

    def _condition(self, op, token, depth=2):
        """A branch reads a comparison, so its variable is found one or two steps earlier."""
        producer = self.producers.get(op["inputs"][-1]["id"]) if op["opcode"] == "CBRANCH" else None
        if token["role"] == "write" or producer is None or not depth:
            return None
        return self._variable(producer, token) or self._condition(producer, token, depth - 1)

    @staticmethod
    def _literal(op, number):
        found = {
            i["id"]
            for i in op["inputs"]
            if i["constant"] and int(i["constant"], 16) == number & ((1 << (i["size"] * 8)) - 1)
        }
        return found.pop() if len(found) == 1 else None
