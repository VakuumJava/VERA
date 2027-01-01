"""The open program: its functions and the full listing of each one."""

import re
from bisect import bisect_right
from functools import cached_property

import ida_bytes
import ida_funcs
import ida_gdl
import ida_hexrays
import ida_nalt
import ida_lines
import ida_name
import ida_segment
import ida_ua

from vera.analysis.scalar_source import return_source
from vera.analysis.value_flow import annotate_values
from vera.engines.ida import database, golang, search
from vera.engines.ida.microcode import MicrocodeTranslator
from vera.engines.ida.tokens import tokenize
from vera.engines.ida.types import TypeOverlay

_HEX = re.compile(r"(?<![0-9A-Za-z_])0[xX][0-9A-Fa-f]+")
_CONVENTION = re.compile(r"__(fastcall|thiscall|stdcall|cdecl|vectorcall)")


class FlowChart:
    """Basic blocks of one function with the instructions inside each."""

    def __init__(self, func, instructions):
        chart = sorted(ida_gdl.FlowChart(func), key=lambda block: block.start_ea)
        self.ranges = [(block.start_ea, block.end_ea, str(block.id)) for block in chart]
        self.block_of, inside = {}, {key: [] for _, _, key in self.ranges}
        for ea, record in instructions.items():
            key = self._containing(ea)
            if key is not None:
                self.block_of[ea] = key
                inside[key].append(record)
        self.nodes = {
            key: {
                "id": key,
                "address": inside[key][0]["address"] if inside[key] else hex(start),
                "end": inside[key][-1]["address"] if inside[key] else hex(max(start, end - 1)),
                "label": f"block_{key}",
                "instructions": inside[key],
            }
            for start, end, key in self.ranges
        }
        self.edges = [
            {"source": str(block.id), "target": str(following.id), "label": "flow"}
            for block in chart
            for following in block.succs()
            if str(following.id) in self.nodes
        ]

    def _containing(self, ea):
        return next((key for start, end, key in self.ranges if start <= ea < end), None)

    def block_at(self, ea):
        """The block of an address. Decompiler temporaries without one belong to the first block."""
        return self.block_of.get(ea) or self._containing(ea) or "0"


class Program:
    def __init__(self):
        self.has_decompiler = bool(ida_hexrays.init_hexrays_plugin())
        if self.has_decompiler:
            for option in ("DEFAULT_RADIX = 16", "ARG_HINTS_MODE = 0"):
                ida_hexrays.change_hexrays_config(option)
        self.is_go = golang.is_go_program()
        self.imagebase = hex(ida_nalt.get_imagebase())
        self.imports = {
            name.lstrip("."): func.start_ea
            for func in database.functions()
            if database.is_imported(func) and (name := ida_funcs.get_func_name(func.start_ea))
        }
        # Functions whose prototype Hex-Rays has already inferred.
        self.decompiled = set()

    # Functions

    def _import_behind(self, func):
        """The import a linker stub such as ``.puts`` jumps to."""
        name = ida_funcs.get_func_name(func.start_ea) or ""
        if database.is_thunk(func) and name.startswith("."):
            return self.imports.get(name[1:])
        return None

    def resolve(self, func):
        """The function itself, or the import when it is only a stub for one."""
        target = self._import_behind(func)
        return (database.function_at(target) if target is not None else None) or func

    def name(self, func):
        return ida_funcs.get_func_name(func.start_ea) or f"sub_{func.start_ea:x}"

    def record(self, func):
        name = self.name(func)
        if self._import_behind(func) is not None:
            name = name[1:]
        return {
            "address": hex(func.start_ea),
            "name": name,
            "size": func.end_ea - func.start_ea,
            "external": database.is_external(func),
            "signature": database.prototype(func) or name,
            "source": "IDA Pro",
        }

    def listed_functions(self):
        """Every function except linker stubs, which would repeat their imports."""
        for func in database.functions():
            if not (database.is_thunk(func) and self.name(func).startswith(".")):
                yield func

    def callees(self, func):
        """Functions called directly. A jump to another function's entry is a tail call."""
        for ea, _ in database.instructions(func.start_ea, func.end_ea):
            for kind, target in database.references_from(ea):
                if kind in database.CALLS or kind in database.JUMPS:
                    callee = database.function_at(target)
                    if callee and (kind in database.CALLS or callee.start_ea == target):
                        callee = self.resolve(callee)
                        if callee.start_ea != func.start_ea:
                            yield callee

    def summary(self):
        records = [self.record(func) for func in self.listed_functions()]
        return {
            "functions": sorted(records, key=lambda record: int(record["address"], 16)),
            "imagebase": self.imagebase,
        }

    @cached_property
    def _symbols(self):
        """All names in the program as two parallel lists, ordered by address."""
        names = sorted(
            (ida_name.get_nlist_ea(index), ida_name.get_nlist_name(index) or "")
            for index in range(ida_name.get_nlist_size())
        )
        return [ea for ea, name in names if name], [name for _, name in names if name]

    def data_name(self, ea):
        """The name at an address, or the nearest one before it in the same segment."""
        if name := ida_name.get_name(ea):
            return name
        addresses, names = self._symbols
        index = bisect_right(addresses, ea) - 1
        segment = ida_segment.getseg(ea)
        if index < 0 or segment is None or addresses[index] < segment.start_ea:
            return ""
        return names[index]

    def search(self, kind, query, start=None, limit=80):
        return search.search(kind, query, start, limit)

    def callgraph(self):
        return search.call_graph(self)

    # Listings

    def types(self):
        self._require_decompiler()
        return TypeOverlay()

    def typed_detail(self, ea, types):
        """A listing under one project's own types, which are gone again afterwards."""
        with self.types().applied(types) as notes:
            value = self.detail(ea)
        return {**value, "warnings": [*notes, *value["warnings"]], "typed": True}

    def _require_decompiler(self):
        if not self.has_decompiler:
            raise RuntimeError("Hex-Rays decompiler unavailable in this IDA installation")

    def detail(self, ea):
        func = database.function_at(ea)
        if func is None:
            raise ValueError(f"No function contains {hex(ea)}")
        self._require_decompiler()
        listing, notes = self._decompile(func)
        lines = [
            _HEX.sub(lambda match: match[0].lower(), ida_lines.tag_remove(line.line))
            for line in listing.get_pseudocode()
        ]
        instructions = decode(func)
        flow = FlowChart(func, instructions)
        operations, parameters = MicrocodeTranslator(self, listing, func, flow).run()
        values, warnings = annotate_values(operations, parameters)
        convention = _CONVENTION.search(database.prototype(func))
        return {
            **self.record(func),
            "pseudocode": "\n".join(lines),
            "instructions": list(instructions.values()),
            "operations": operations,
            "parameters": parameters,
            "calling_convention": convention[1] if convention else "unknown",
            "xrefs": self._references(func, instructions),
            "cfg": {"nodes": list(flow.nodes.values()), "edges": flow.edges},
            "line_map": tokenize(self, listing, lines, func, operations),
            "values": values,
            "return_source": return_source(operations, parameters)
            if values
            else {"reason": "No scalar values available."},
            "language": database.language(),
            "imagebase": self.imagebase,
            "source": "IDA Pro / Hex-Rays",
            "warnings": [*notes, *warnings],
        }

    def _decompile(self, func):
        note = None
        # Inferring callees first gives calls their real argument widths. Go is
        # different: Hex-Rays would guess a prototype for the stack-switch
        # helper that then breaks every function calling it.
        if self.is_go:
            note = golang.prepare(func)
        else:
            self._infer_callees(func)
        failure = ida_hexrays.hexrays_failure_t()
        listing = ida_hexrays.decompile(func.start_ea, failure, 0)
        self.decompiled.add(func.start_ea)
        if listing is None and self.is_go and (recovered := golang.recover(func, failure)):
            listing, note = recovered
        if listing is None:
            reason = f": {failure.desc()}" if failure.code else ""
            raise RuntimeError("IDA could not decompile this function" + reason)
        return listing, [note] if note else []

    def _infer_callees(self, func):
        """IDA stores a prototype only after it has decompiled the function once."""
        inferred = False
        for callee in self.callees(func):
            if callee.start_ea not in self.decompiled and not database.is_external(callee):
                self.decompiled.add(callee.start_ea)
                ida_hexrays.decompile(callee.start_ea)
                inferred = True
        if inferred:
            ida_hexrays.clear_cached_cfuncs()

    def _references(self, func, instructions):
        rows = [
            {
                "from": hex(ea),
                "to": hex(target),
                "type": database.reference_name(kind),
                "name": ida_name.get_name(target) or "",
                "direction": "outgoing",
            }
            for ea in instructions
            for kind, target in database.references_from(ea)
            if target not in (0, database.BADADDR)
        ]
        for kind, source in database.references_to(func.start_ea):
            caller = database.function_at(source)
            rows.append(
                {
                    "from": hex(source),
                    "to": hex(func.start_ea),
                    "type": database.reference_name(kind),
                    "name": self.name(caller) if caller else "",
                    "function_address": hex(caller.start_ea) if caller else None,
                    "direction": "incoming",
                }
            )
        return rows


def decode(func):
    """Instructions of a function by address, in the order they are stored."""
    result, ea = {}, func.start_ea
    while ea < func.end_ea:
        instruction = ida_ua.insn_t()
        size = ida_ua.decode_insn(instruction, ea)
        if size <= 0:
            ea = ida_bytes.next_head(ea, func.end_ea)
            continue
        text = database.disassembly(ea)
        result[ea] = {
            "address": hex(ea),
            "bytes": ida_bytes.get_bytes(ea, size).hex(" "),
            "mnemonic": (instruction.get_canon_mnem() or text.split(" ")[0]).upper(),
            "text": text,
            "pcode": [],
        }
        ea += size
    return result
