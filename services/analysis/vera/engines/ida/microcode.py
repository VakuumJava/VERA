"""Hex-Rays microcode rewritten as the P-code-like operations that the analysis reads.

Every operation keeps the instruction address it came from. Variables are in SSA
form: a write creates a value, and a join of several paths creates a MULTIEQUAL.

Each block is translated once. A variable read before its first write in a block
stays an open operand, which is filled in when the values of all blocks are known.
"""

import hashlib
from functools import cache, cached_property

import ida_hexrays as hr
import ida_idp

from vera.engines.ida import database
from vera.engines.ida.vocabulary import BINARY, CALLS, CONDITIONS, EXTENSIONS, UNARY

OPCODES = {
    value: name for name in dir(hr) if name.startswith("m_") and isinstance(value := getattr(hr, name), int)
}
COPIES = {"m_mov", "m_ldc"}
RETURN_INSTRUCTIONS = {"RET", "RETN", "RETF"}


def _operand(ident, text, size, space, *, constant=None, symbol=None, data_type=None, parameter=None):
    return {
        "id": ident,
        "text": text,
        "size": size,
        "constant": constant,
        "space": space,
        "symbol_id": symbol,
        "data_type": data_type,
        "parameter_index": parameter,
    }


def _constant(value, size):
    number = value & ((1 << (size * 8)) - 1)
    return _operand(f"const:{number:x}:{size}", hex(number), size, "const", constant=hex(number))


def _memory(ea, size=8):
    return _operand(f"ram:{ea:x}:{size}", f"(ram, {hex(ea)}, {size})", size, "ram")


def _size(mop):
    """Size in bytes, or None where Hex-Rays does not state one."""
    return mop.size if mop.size > 0 else None


def type_text(variable):
    return variable.type().dstr() or "undefined"


class MicrocodeTranslator:
    def __init__(self, program, listing, func, flow):
        self.program, self.func, self.flow = program, func, flow
        self.microcode = listing.mba
        self.variables = list(listing.lvars)
        self.operations = []
        self.counter = 0
        blocks = (self.microcode.get_mblock(index) for index in range(self.microcode.qty))
        self.blocks = [block for block in blocks if block.head is not None]
        self.starts = {block.serial: block.start for block in self.blocks}
        # Per block: values it writes last, and open operands it reads from outside.
        self.written = {block.serial: {} for block in self.blocks}
        self.open = {block.serial: {} for block in self.blocks}
        self.values, self.reads = {}, {}
        self.merges = {}

    def run(self):
        for block in self.blocks:
            self.values, self.reads = self.written[block.serial], self.open[block.serial]
            instruction = block.head
            while instruction:
                self._statement(instruction)
                instruction = instruction.next
        self._connect_blocks()
        self._complete_returns()
        return self.operations, self.parameters

    # Variables

    @cached_property
    def parameters(self):
        arguments = [index for index, v in enumerate(self.variables) if v.is_arg_var]
        return [
            {
                "index": position,
                "symbol_id": str(index),
                "name": self.variables[index].name or f"a{position + 1}",
                "type": type_text(self.variables[index]),
                "size": self.variables[index].width,
            }
            for position, index in enumerate(arguments)
        ]

    @cached_property
    def _parameter_index(self):
        return {int(p["symbol_id"]): p["index"] for p in self.parameters}

    @cache  # noqa: B019 - one translator lives for one function
    def _description(self, index):
        """Name, size, storage and type of a variable."""
        variable = self.variables[index]
        on_stack = variable.is_stk_var() and not variable.is_arg_var
        return (
            variable.name or f"var_{index}",
            variable.width,
            "stack" if on_stack else "register",
            type_text(variable),
        )

    def _variable(self, index, ident, size=None, parameter=None):
        name, width, space, data_type = self._description(index)
        return _operand(
            ident, name, size or width, space, symbol=str(index), data_type=data_type, parameter=parameter
        )

    def _initial(self, index):
        """The value a variable has when the function starts."""
        return self._variable(index, f"lvar:{index}:base", parameter=self._parameter_index.get(index))

    def _read_variable(self, mop):
        index, offset = mop.l.idx, mop.l.off
        width = self.variables[index].width
        size = _size(mop) or width
        if offset or size != width:
            return self._variable(index, f"lvar:{index}:{offset}:{size}", size)
        if self.variables[index].is_result_var:
            return self._initial(index)
        if index in self.values:
            return self.values[index]
        if index not in self.reads:
            self.reads[index] = self._initial(index)
        return self.reads[index]

    # Operations

    def _next_id(self, ea):
        self.counter += 1
        return f"{hex(ea)}:{self.counter}"

    def _temporary(self, ea, size, text="(unique)"):
        return _operand(f"v:{self._next_id(ea)}", text, size, "unique")

    def _add(self, ea, opcode, inputs, output=None, callee=None):
        self.operations.append(
            {
                "id": self._next_id(ea),
                "address": hex(ea),
                "block": self.flow.block_at(ea),
                "opcode": opcode,
                "inputs": inputs,
                "output": output,
                "callee": callee,
            }
        )
        return output

    def _calculate(self, ea, opcode, inputs, size):
        return self._add(ea, opcode, inputs, self._temporary(ea, size))

    # Operands

    def _value(self, mop, ea, size=None):
        """The operand of a microcode operand. A nested instruction becomes operations first."""
        kind, known = mop.t, _size(mop)
        if kind == hr.mop_l:
            return self._read_variable(mop)
        if kind == hr.mop_n:
            return _constant(mop.nnn.value, known or size or 8)
        if kind == hr.mop_d:
            return self._expression(mop.d, ea, size or known)
        if kind == hr.mop_z:
            return _constant(0, size or 8)
        if kind == hr.mop_v:
            return _memory(mop.g, known or 8)
        if kind == hr.mop_b:
            start = self.microcode.get_mblock(mop.b).start
            return {**_memory(start), "text": mop.dstr()}
        if kind == hr.mop_r:
            name = ida_idp.get_reg_name(mop.r, known or 1) or mop.dstr()
            return _operand(f"reg:{mop.r}:{known or 1}", name, known or 1, "register")
        if kind == hr.mop_str:
            text = mop.dstr()
            digest = hashlib.blake2s(text.encode("utf-8", "surrogatepass")).hexdigest()[:12]
            return _operand(f"str:{digest}:{known or 1}", text, known or 1, "const")
        if kind == hr.mop_a:
            return self._temporary(ea, size or 8, mop.dstr())
        return self._temporary(ea, known or 8, mop.dstr()[:120])

    def _address(self, instruction, fallback):
        return instruction.ea if instruction.ea != database.BADADDR else fallback

    def _expression(self, ins, ea, size=None):
        """Add the operations of one instruction and return the operand with its result."""
        name = OPCODES[ins.opcode]
        ea = self._address(ins, ea)
        size = _size(ins.d) or size
        if name in CALLS:
            return self._call(ins, ea, size)
        if name == "m_ldx":
            pointer = self._value(ins.r, ea, size)
            return self._calculate(ea, "LOAD", [_constant(0, 4), pointer], size or pointer["size"])
        left = self._value(ins.l, ea)
        size_or_left = size or left["size"]
        if name in COPIES:
            return self._calculate(ea, "COPY", [left], size_or_left)
        if name in UNARY:
            return self._calculate(ea, UNARY[name], [left], size_or_left)
        if name == "m_lnot":
            return self._calculate(ea, "INT_EQUAL", [left, _constant(0, left["size"])], size_or_left)
        if name in EXTENSIONS:
            opcode = "COPY" if size_or_left == left["size"] else EXTENSIONS[name]
            return self._calculate(ea, opcode, [left], size_or_left)
        if name == "m_low":
            return self._calculate(ea, "SUBPIECE", [left, _constant(0, 4)], size_or_left)
        if name == "m_high":
            size = size or max(1, left["size"] // 2)
            return self._calculate(ea, "SUBPIECE", [left, _constant(left["size"] - size, 4)], size)
        if name == "m_sets":
            return self._calculate(ea, "INT_SLESS", [left, _constant(0, left["size"])], 1)
        if name in BINARY:
            right = self._value(ins.r, ea)
            if name.startswith("m_set"):
                size_or_left = 1
            return self._calculate(ea, BINARY[name], [left, right], size_or_left)
        # Anything else keeps its microcode name, so nobody takes it for a solved step.
        inputs = [left] if ins.r.t == hr.mop_z else [left, self._value(ins.r, ea)]
        return self._calculate(ea, f"IDA_{name.upper()}", inputs, size_or_left)

    @cache  # noqa: B019
    def _callee(self, ea):
        func = database.function_at(ea)
        if func is None:
            return None
        return {**self.program.record(self.program.resolve(func)), "call_target": hex(ea)}

    def _call(self, ins, ea, size):
        details = ins.d.f if ins.d.t == hr.mop_f else None
        callee = None
        if OPCODES[ins.opcode] == "m_call" and ins.l.t == hr.mop_v:
            opcode, target = "CALL", _memory(ins.l.g)
            callee = self._callee(ins.l.g)
        else:
            opcode = "CALLOTHER" if ins.l.t == hr.mop_h else "CALLIND"
            target = self._value(ins.l, ea)
        arguments = [self._value(a, ea, _size(a)) for a in details.args] if details else []
        output = None
        if details and not details.return_type.empty() and not details.return_type.is_void():
            returned = details.return_type.get_size()
            known = 0 < returned < database.BADADDR
            output = self._temporary(ea, returned if known else size or 8, "call_result")
        self._add(ea, opcode, [target, *arguments], output, callee)
        return output or self._temporary(ea, 8, "call_result")

    # Statements

    def _statement(self, ins):
        name = OPCODES[ins.opcode]
        ea = self._address(ins, self.func.start_ea)
        if name == "m_nop":
            return
        if name == "m_goto":
            self._add(ea, "BRANCH", [self._jump_target(ins.l)])
        elif name == "m_ijmp":
            self._add(ea, "BRANCH", [self._value(ins.l, ea)])
        elif name == "m_jtbl":
            self._add(ea, "CBRANCH", [self._jump_target(ins.r), self._value(ins.l, ea)])
        elif name == "m_jcnd" or name in CONDITIONS:
            self._branch(ins, ea, name)
        elif name == "m_ret":
            self._return(ea, None if ins.l.t == hr.mop_z else self._value(ins.l, ea))
        elif name == "m_stx":
            value = self._value(ins.l, ea)
            self._add(ea, "STORE", [_constant(0, 4), self._value(ins.d, ea), value])
        elif name in COPIES:
            self._assign(ins.d, ea, self._value(ins.l, ea, _size(ins.d)), copied=True)
        else:
            self._assign(ins.d, ea, self._expression(ins, ea))

    def _assign(self, target, ea, value, copied=False):
        if target.t != hr.mop_l:
            if copied:
                self._calculate(ea, "COPY", [value], value["size"])
            return
        index = target.l.idx
        name, width, space, data_type = self._description(index)
        whole = not target.l.off and _size(target) in (None, width)
        if copied or not whole:
            # Writing a part keeps the other bytes. The sizes then differ, so the
            # analysis treats the new value as unknown instead of guessing them.
            value = self._add(ea, "COPY", [value], self._variable(index, f"v:{self._next_id(ea)}"))
        else:
            value.update(text=name, space=space, symbol_id=str(index), data_type=data_type)
        if self.variables[index].is_result_var:
            self._return(ea, value)
        else:
            self.values[index] = value

    def _return(self, ea, value=None):
        self._add(ea, "RETURN", [_constant(0, 8), *([value] if value else [])])

    def _jump_target(self, mop):
        ea = 0
        if mop.t == hr.mop_b:
            ea = self.microcode.get_mblock(mop.b).start
        elif mop.t == hr.mop_n:
            ea = mop.nnn.value
        # Hex-Rays adds blocks of its own that have no address in the file.
        return _memory(ea if ea != database.BADADDR else 0)

    def _branch(self, ins, ea, name):
        target = self._jump_target(ins.d)
        left = self._value(ins.l, ea)
        if name == "m_jcnd":
            opcode, inputs = "INT_NOTEQUAL", [left, _constant(0, left["size"])]
        else:
            opcode, swapped = CONDITIONS[name]
            right = self._value(ins.r, ea, left["size"])
            inputs = [right, left] if swapped else [left, right]
        self._add(ea, "CBRANCH", [target, self._calculate(ea, opcode, inputs, 1)])

    # Values across blocks

    @cached_property
    def _predecessors(self):
        result = {serial: [] for serial in self.starts}
        for block in self.blocks:
            for following in block.succs():
                if following.serial in result:
                    result[following.serial].append(block.serial)
        return result

    @cached_property
    def _successors(self):
        result = {serial: [] for serial in self.starts}
        for serial, sources in self._predecessors.items():
            for source in sources:
                result[source].append(serial)
        return result

    @cache  # noqa: B019
    def _reached_by(self, index):
        """Blocks that can be entered after the variable got a value."""
        sources = [serial for serial, values in self.written.items() if index in values]
        if index in self._parameter_index:
            sources += [serial for serial, before in self._predecessors.items() if not before]
        reached, waiting = set(), [s for source in sources for s in self._successors[source]]
        while waiting:
            serial = waiting.pop()
            if serial not in reached:
                reached.add(serial)
                waiting += self._successors[serial]
        return reached

    @cached_property
    def _changed(self):
        return {index for values in self.written.values() for index in values}

    def _at_entry(self, serial, index):
        """The value of a variable on entry to a block. A join of paths gets a merge."""
        while index in self._changed and serial in self._reached_by(index):
            before = self._predecessors[serial]
            if len(before) > 1 or serial in before:
                return self._merge(serial, index)
            serial = before[0]
            if index in self.written[serial]:
                return self.written[serial][index]
        return self._initial(index)

    def _merge(self, serial, index):
        key = (serial, index)
        if key not in self.merges:
            self.merges[key] = self._variable(index, f"v:{hex(self.starts[serial])}:phi{index}")
            self.waiting.append(key)
        return self.merges[key]

    def _connect_blocks(self):
        self.waiting, inputs = [], {}
        for serial, reads in self.open.items():
            for index, operand in reads.items():
                operand.update(self._at_entry(serial, index))
        while self.waiting:
            serial, index = key = self.waiting.pop()
            inputs[key] = [
                self.written[before].get(index) or self._at_entry(before, index)
                for before in self._predecessors[serial]
            ]
        order = {block.serial: position for position, block in enumerate(self.blocks)}
        for key in sorted(self.merges, key=lambda key: (order[key[0]], key[1])):
            self._add(self.starts[key[0]], "MULTIEQUAL", inputs[key], self.merges[key])

    def _complete_returns(self):
        """Hex-Rays writes no statement for a plain return, so its instruction gets one."""
        returning = {op["block"] for op in self.operations if op["opcode"] == "RETURN"}
        for key, node in self.flow.nodes.items():
            last = node["instructions"][-1] if node["instructions"] else None
            if last and key not in returning and last["mnemonic"] in RETURN_INSTRUCTIONS:
                returning.add(key)
                self._return(int(last["address"], 16))
        if not returning:
            last = self.operations[-1]["address"] if self.operations else hex(self.func.start_ea)
            self._return(int(last, 16))
