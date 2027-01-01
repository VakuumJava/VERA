"""Go programs switch stacks in helpers that Hex-Rays cannot analyze by itself.

Every function that may grow its stack calls such a helper. Hex-Rays gives up on
the caller unless the helper is known not to return, so it gets that prototype.
Nothing in the file or its instructions changes, and the listing says what was done.
"""

import ida_funcs
import ida_hexrays
import ida_typeinf

from vera.engines.ida import database

HELPER_SIZE = 0x400


def is_go_program():
    return any(
        name in {".gopclntab", ".go.buildinfo"} or name.startswith(".go.")
        for name in database.segment_names()
    )


def _mark_noreturn(ea):
    return bool(ida_typeinf.apply_cdecl(None, ea, "void __noreturn(void);"))


def prepare(func):
    """Type a named helper before Hex-Rays guesses a prototype for it. Returns a warning."""
    name = ida_funcs.get_func_name(func.start_ea) or ""
    if "morestack" not in name.lower() or not _mark_noreturn(func.start_ea):
        return None
    return (
        f"Typed Go stack-switch helper {name} at {hex(func.start_ea)} "
        "as noreturn before decompiling it (heuristic)."
    )


def _switches_stack(func):
    """Recognize the helper by its code, since names are often stripped."""
    if "morestack" in (ida_funcs.get_func_name(func.start_ea) or "").lower():
        return True
    if func.end_ea - func.start_ea > HELPER_SIZE:
        return False
    reads_goroutine = replaces_stack = False
    for ea, _ in database.instructions(func.start_ea, func.end_ea):
        text = database.disassembly(ea).lower().replace(" ", "")
        reads_goroutine |= "fs:" in text
        replaces_stack |= text.startswith(("movrsp,", "learsp,"))
        if reads_goroutine and replaces_stack:
            return True
    return False


def recover(func, failure):
    """Retry a failed decompilation once. Returns the listing and a warning, or None."""
    if failure.code != ida_hexrays.MERR_BADCALL:
        return None
    target = next(
        (to for kind, to in database.references_from(failure.errea) if kind in database.CALLS), None
    )
    helper = database.function_at(target) if target is not None else None
    if helper is None or database.is_external(helper) or not _switches_stack(helper):
        return None
    if not _mark_noreturn(helper.start_ea):
        return None
    ida_hexrays.clear_cached_cfuncs()
    listing = ida_hexrays.decompile(func.start_ea, ida_hexrays.hexrays_failure_t(), 0)
    if listing is None:
        return None
    name = ida_funcs.get_func_name(helper.start_ea) or hex(helper.start_ea)
    return listing, (
        "Recovered Hex-Rays call analysis for this function by treating direct callee "
        f"{name} at {hex(helper.start_ea)} as noreturn (heuristic)."
    )
