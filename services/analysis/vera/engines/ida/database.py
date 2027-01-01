"""Short questions to the open IDA database."""

import re

import ida_bytes
import ida_funcs
import ida_ida
import ida_idaapi
import ida_lines
import ida_segment
import ida_ua
import ida_xref
import idc

from vera.engines.ida.vocabulary import REFERENCES

BADADDR = ida_idaapi.BADADDR
CALLS = {ida_xref.fl_CF, ida_xref.fl_CN}
JUMPS = {ida_xref.fl_JF, ida_xref.fl_JN}
_REFERENCE_NAMES = {getattr(ida_xref, name): text for name, text in REFERENCES.items()}

# IDA writes 0x1f as 1Fh. The rest of VERA reads only the 0x form.
_IDA_HEX = re.compile(r"(?<![A-Za-z0-9_])([0-9][0-9A-Fa-f]*)h(?![A-Za-z0-9_])")

_PROCESSORS = {
    "metapc": "x86",
    "ARM": "ARM",
    "ARM64": "AARCH64",
    "MIPS": "MIPS",
    "PPC": "PowerPC",
    "PPC64": "PowerPC",
    "RISCV": "RISCV",
}


def functions():
    for index in range(ida_funcs.get_func_qty()):
        yield ida_funcs.getn_func(index)


def function_at(ea):
    return ida_funcs.get_func(ea)


def is_imported(func):
    segment = ida_segment.getseg(func.start_ea)
    return segment is not None and segment.type == ida_segment.SEG_XTRN


def is_thunk(func):
    return bool(func.flags & ida_funcs.FUNC_THUNK)


def is_external(func):
    return is_imported(func) or is_thunk(func)


def prototype(func):
    return idc.get_type(func.start_ea) or ""


def references_from(ea):
    block = ida_xref.xrefblk_t()
    found = block.first_from(ea, ida_xref.XREF_ALL)
    while found:
        yield block.type, block.to
        found = block.next_from()


def references_to(ea):
    block = ida_xref.xrefblk_t()
    found = block.first_to(ea, ida_xref.XREF_ALL)
    while found:
        yield block.type, block.frm
        found = block.next_to()


def reference_name(kind):
    return _REFERENCE_NAMES.get(kind, f"XREF_{kind}")


def _code_segments():
    for index in range(ida_segment.get_segm_qty()):
        segment = ida_segment.getnseg(index)
        if segment.type == ida_segment.SEG_CODE:
            yield segment.start_ea, segment.end_ea


def instructions(start=0, end=BADADDR):
    """Decoded instructions of all code segments between two addresses."""
    for low, high in _code_segments():
        ea, high = max(low, start), min(high, end)
        while ea < high:
            instruction = ida_ua.insn_t()
            size = ida_ua.decode_insn(instruction, ea)
            if size > 0:
                yield ea, instruction
                ea += size
            else:
                ea = ida_bytes.next_head(ea, high)


def disassembly(ea):
    text = ida_lines.tag_remove(idc.generate_disasm_line(ea, 0) or "")
    text = _IDA_HEX.sub(lambda match: "0x" + match[1].lower(), " ".join(text.split()))
    return "ret" if text == "retn" else text


def segment_names():
    return [
        idc.get_segm_name(ida_segment.getnseg(index).start_ea) or ""
        for index in range(ida_segment.get_segm_qty())
    ]


def language():
    processor = ida_ida.inf_get_procname()
    order = "BE" if ida_ida.inf_is_be() else "LE"
    bits = 64 if ida_ida.inf_is_64bit() else 32
    return f"{_PROCESSORS.get(processor, processor)}:{order}:{bits}:default"
