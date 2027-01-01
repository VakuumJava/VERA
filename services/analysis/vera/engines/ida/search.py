"""Searches over the whole program and its call graph."""

import time

import ida_funcs
import ida_name
import ida_ua

from vera.analysis.value_flow import parse_integer
from vera.engines.ida import database

MAX_SCANNED = 100_000
MAX_SECONDS = 10
MAX_FUNCTIONS = 10_000
MASK = 2**64 - 1


class Page:
    """Rows of one answer. ``full`` tells when to stop and continue with the next request."""

    def __init__(self, limit):
        self.limit, self.rows, self.scanned = limit, [], 0
        self.deadline = time.monotonic() + MAX_SECONDS

    def full(self):
        return len(self.rows) >= self.limit or self.scanned >= MAX_SCANNED or time.monotonic() > self.deadline

    def add(self, ea, text, label=""):
        func = database.function_at(ea)
        self.rows.append(
            {
                "address": hex(ea),
                "text": text[:512],
                "symbol": label[:256],
                "function_name": ida_funcs.get_func_name(func.start_ea) if func else None,
                "function_address": hex(func.start_ea) if func else None,
            }
        )


def search(kind, query, start=None, limit=80):
    page = Page(limit)
    if kind == "references":
        cursor = _references(page, int(query, 16), int(start, 16) if start else 0)
    else:
        cursor = _instructions(page, kind, query, start)
    return {"items": page.rows, "scanned": page.scanned, "next": cursor, "kind": kind, "query": query}


def _references(page, target, skip):
    if skip > MAX_SCANNED:
        raise ValueError("Narrow the search after the first 100,000 references")
    found = sorted(
        (ea, database.reference_name(kind))
        for kind, ea in database.references_to(target)
        if ea not in (0, database.BADADDR)
    )
    for index, (ea, label) in enumerate(found[skip:], skip):
        if page.full():
            return hex(index)
        page.scanned += 1
        page.add(ea, database.disassembly(ea), label)
    return None


def _instructions(page, kind, query, start):
    begin = int(start, 16) if start else 0
    if start and not begin:
        raise ValueError("The search position is outside this program's address space")
    number = parse_integer(query, 64) if kind == "constant" else None
    needle = "".join(query.lower().split())
    for ea, instruction in database.instructions(begin):
        if page.full():
            return hex(ea)
        page.scanned += 1
        if number is not None:
            if number in _constants(instruction):
                page.add(ea, database.disassembly(ea))
            continue
        text, callees = database.disassembly(ea), _callee_names(instruction)
        if needle in "".join(text.lower().split()) or any(needle in name.lower() for name in callees):
            page.add(ea, text, " ".join(callees))
    return None


def _constants(instruction):
    for operand in instruction.ops:
        if operand.type == ida_ua.o_imm:
            yield operand.value & MASK
        elif operand.type == ida_ua.o_displ:
            yield operand.addr & MASK


def _callee_names(instruction):
    names = (ida_name.get_name(o.addr) for o in instruction.ops if o.type == ida_ua.o_near and o.addr)
    return [name for name in names if name]


def call_graph(program):
    nodes, edges = [], {}
    for func in program.listed_functions():
        nodes.append(program.record(func))
        if len(nodes) > MAX_FUNCTIONS:
            raise ValueError("Call graph exceeds the 10,000 function budget")
        source = hex(func.start_ea)
        for callee in program.callees(func):
            edge = (source, hex(callee.start_ea))
            edges.setdefault(edge, {"source": edge[0], "target": edge[1], "label": "call"})
    return {"nodes": nodes, "edges": list(edges.values())}
