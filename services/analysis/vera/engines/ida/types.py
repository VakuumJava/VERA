"""User types over an IDA database, applied for one request and removed again.

Several projects can hold the same file and share one analyzed database. Types
belong to a project, so a request brings its own set, and the database returns
to the original types before the next request.
"""

import re
from contextlib import contextmanager

import ida_hexrays
import ida_nalt
import ida_typeinf

from vera.engines.ida.declarations import split_declarations


class DatabaseDirty(RuntimeError):
    """The original types could not be restored. This worker must not be reused."""


class TypeOverlay:
    def __init__(self):
        self.til = ida_typeinf.get_idati()

    def parse(self, text, what):
        info = ida_typeinf.tinfo_t()
        text = text.strip().rstrip(";").strip()
        if not text or ";" in text or "{" in text:
            raise ValueError(f"{what}: enter one type without braces. Declare structures under Declarations.")
        name = ida_typeinf.parse_decl(info, self.til, text + ";", ida_typeinf.PT_SIL)
        if name is None and "(" in text:
            # IDA prints a function type without a name, but reads only a named one.
            at = text.index("(")
            named = f"{text[:at]} vera_unnamed{text[at:]};"
            name = ida_typeinf.parse_decl(info, self.til, named, ida_typeinf.PT_SIL)
        if name is None or info.empty():
            raise ValueError(f"{what}: IDA does not know this type: {text[:200]}")
        return info

    def show(self, info):
        return str(info.dstr())

    def _stored_types(self):
        til = self.til
        return {
            ordinal: (
                ida_typeinf.get_numbered_type_name(til, ordinal),
                ida_typeinf.get_numbered_type(til, ordinal),
            )
            for ordinal in range(1, ida_typeinf.get_ordinal_limit(til))
            if ida_typeinf.get_numbered_type_name(til, ordinal)
        }

    def _declare(self, text, before):
        flags = ida_typeinf.HTI_DCL | ida_typeinf.HTI_PAKDEF
        for line, declaration in split_declarations(text):
            if ida_typeinf.parse_decls(self.til, declaration, None, flags):
                raise ValueError(f"Line {line}: IDA could not read this declaration: {declaration[:160]}")
        now = self._stored_types()
        for ordinal, (name, value) in before.items():
            if now.get(ordinal, (None, None))[1] != value:
                raise ValueError(f"The program already has its own type {name}. Choose a different name.")
        return [value[0] for key, value in now.items() if key not in before]

    def _undeclare(self, before):
        til = self.til
        now = self._stored_types()
        for ordinal in sorted(now.keys() - before.keys(), reverse=True):
            ida_typeinf.del_numbered_type(til, ordinal)
        for ordinal, (name, value) in before.items():
            if now.get(ordinal, (None, None))[1] != value:
                ida_typeinf.set_numbered_type(til, ordinal, ida_typeinf.NTF_REPLACE, name, *value)
        if self._stored_types() != before:
            raise DatabaseDirty("IDA could not restore the original types. Its worker was restarted.")

    @staticmethod
    def location(variable):
        if variable.is_stk_var():
            return f"{variable.defea:x}:s{variable.get_stkoff()}"
        if variable.is_reg_var():
            return f"{variable.defea:x}:r{variable.get_reg1()}"
        return None

    def _variables(self, address):
        ida_hexrays.clear_cached_cfuncs()
        listing = ida_hexrays.decompile(address)
        if listing is None:
            raise ValueError(f"IDA cannot decompile {hex(address)}, so its variables have no types to change")
        return listing, [listing.lvars[i] for i in range(listing.lvars.size())]

    def _type_variables(self, address, wanted, notes):
        listing, variables = self._variables(address)
        placed = []
        for name, entry in wanted.items():
            info = self.parse(entry["type"], f"Type of {name}")
            if info.is_func():
                raise ValueError(f"Type of {name}: a variable cannot be a function. Use a pointer to it.")
            found = [
                v
                for v in variables
                if v.name and (self.location(v) == entry["where"] if entry.get("where") else v.name == name)
            ]
            if len(found) != 1:
                if not entry.get("where"):
                    raise ValueError(f"{name} is not a variable in {hex(address)}")
                notes.append(f"The type of {name} was not applied. IDA no longer has this variable here.")
                continue
            if found[0].is_arg_var:
                raise ValueError(f"{name} is a parameter. Change the function type instead.")
            entry["where"] = self.location(found[0])
            if entry["where"] is None:
                raise ValueError(f"{name} is split between places, so IDA cannot give it another type")
            saved = ida_hexrays.lvar_saved_info_t()
            saved.ll = found[0]
            saved.type = info
            placed.append((name, entry, saved, info))
        for name, _entry, saved, _info in placed:
            if not ida_hexrays.modify_user_lvar_info(address, ida_hexrays.MLI_TYPE, saved):
                raise ValueError(f"IDA rejected the type of {name}")
        if placed:
            _listing, variables = self._variables(address)
            now = {self.location(v): v for v in variables if v.name}
            for name, entry, _saved, info in placed:
                current = now.get(entry["where"])
                if current is None or not current.type().equals_to(info):
                    kept = self.show(current.type()) if current is not None else "another layout"
                    notes.append(f"IDA kept {kept} for {name} instead of {entry['type']}.")
        del listing

    @contextmanager
    def applied(self, types):
        """Yield notes about parts IDA did not accept. The types are gone on exit."""
        before = self._stored_types()
        prototypes, settings, notes = [], [], []
        try:
            if types.get("declarations", "").strip():
                self._declare(types["declarations"], before)
            for address, text in types.get("functions", {}).items():
                ea = int(address, 16)
                info = self.parse(text, f"Type of {address}")
                if not info.is_func():
                    raise ValueError(
                        f"Type of {address}: enter a function type, for example int f(char *text)"
                    )
                old = ida_typeinf.tinfo_t()
                prototypes.append((ea, old if ida_nalt.get_tinfo(old, ea) else None))
                if not ida_typeinf.apply_tinfo(ea, info, ida_typeinf.TINFO_DEFINITE):
                    raise ValueError(f"IDA rejected the type of {address}")
            for address, wanted in types.get("variables", {}).items():
                ea = int(address, 16)
                old = ida_hexrays.lvar_uservec_t()
                ida_hexrays.restore_user_lvar_settings(old, ea)
                settings.append((ea, old))
                self._type_variables(ea, wanted, notes)
            ida_hexrays.clear_cached_cfuncs()
            yield notes
        finally:
            for ea, old in settings:
                ida_hexrays.save_user_lvar_settings(ea, old)
            for ea, old in reversed(prototypes):
                if old is None:
                    ida_nalt.del_tinfo(ea)
                elif not ida_typeinf.apply_tinfo(ea, old, ida_typeinf.TINFO_DEFINITE):
                    raise DatabaseDirty("IDA could not restore a function type. Its worker was restarted.")
            ida_hexrays.clear_cached_cfuncs()
            self._undeclare(before)

    def check(self, types):
        """Normalize a full set once, before it is stored."""
        with self.applied(types) as notes:
            return {"types": types, "notes": [*notes, *self._undeclared(types)]}

    def _undeclared(self, types):
        """C allows a pointer to an unknown structure, so a typo in its name is legal."""
        texts = [
            *types.get("functions", {}).values(),
            *(v["type"] for rows in types.get("variables", {}).values() for v in rows.values()),
        ]
        names = {n for text in texts for n in re.findall(r"\b(?:struct|union|enum)\s+([A-Za-z_]\w*)", text)}
        for name in sorted(names):
            info = ida_typeinf.tinfo_t()
            if not info.get_named_type(self.til, name) or info.is_forward_decl():
                yield f"{name} has no declaration, so its fields are unknown. Declare it under Structures and enums."
