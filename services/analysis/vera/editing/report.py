"""The reader's notes on one binary as Markdown or as a script for IDA."""

import json
import re

from vera.editing.patches import describe

COLORS = {"red": 0x5B4BE0, "amber": 0x3FA3E8, "green": 0x6FB55A, "blue": 0xD99050, "violet": 0xC77B9A}


def collect(binary, metadata, summary, annotations, patches, types, names, read):
    """One plain structure behind every export. Addresses stay strings."""
    functions = {f["address"]: f for f in (summary or {}).get("functions", [])}
    rows = sorted(functions.values(), key=lambda f: int(f["address"], 16))

    def owner(address):
        value = int(address, 16)
        return next(
            (
                f
                for f in rows
                if not f["external"] and int(f["address"], 16) <= value < int(f["address"], 16) + f["size"]
            ),
            None,
        )

    entries, inside = [], []
    for note in sorted(annotations, key=lambda a: int(a["address"], 16)):
        function = functions.get(note["address"])
        row = {
            "address": note["address"],
            "name": note["name"] or (function["name"] if function else None),
            "original": function["name"] if function else None,
            "renamed": bool(note["name"]),
            "comment": note["comment"],
            "bookmark": bool(note["bookmark"]),
            "color": note.get("color"),
        }
        if function:
            entries.append(row)
        else:
            around = owner(note["address"])
            inside.append({**row, "function": around["address"] if around else None})
    variables = []
    for key, name in names.items():
        address, _symbol, original = json.loads(key)
        variables.append({"function": address, "original": original, "name": name})
    aliases = {a["address"]: a["name"] for a in annotations if a["name"]}
    return {
        "binary": {k: binary[k] for k in ("name", "sha256", "size")},
        "metadata": metadata,
        "functions": entries,
        "inside": inside,
        "variables": sorted(variables, key=lambda v: (int(v["function"], 16), v["original"])),
        "types": types or {},
        "patches": describe(patches, metadata["sections"], read),
        "labels": {a: aliases.get(a, f["name"]) for a, f in functions.items()},
    }


def _cell(text):
    return re.sub(r"\s+", " ", str(text)).replace("\\", "\\\\").replace("|", "\\|").replace("<", "&lt;")


def _code(text):
    text = re.sub(r"\s+", " ", str(text)).replace("|", "\\|")
    fence = "`" * (max((len(run) for run in re.findall("`+", text)), default=0) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def _table(head, rows):
    return [
        "| " + " | ".join(head) + " |",
        "|" + " --- |" * len(head),
        *("| " + " | ".join(row) + " |" for row in rows),
        "",
    ]


def _short(value, limit=24):
    pairs = " ".join(value[i : i + 2] for i in range(0, min(len(value), limit * 2), 2))
    return pairs + (f" … {len(value) // 2} bytes" if len(value) > limit * 2 else "")


def markdown(data):
    binary, meta, labels = data["binary"], data["metadata"], data["labels"]
    out = [f"# {_cell(binary['name'])}", ""]
    out += _table(
        ["File", ""],
        [
            [
                "Format",
                _cell(
                    f"{meta['format']} · {meta['architecture']} · {meta['bits']}-bit · {meta['endianness'].lower()}-endian"
                ),
            ],
            ["Size", f"{binary['size']} bytes"],
            ["SHA-256", _code(binary["sha256"])],
            ["Entry point", _code(meta["entrypoint"])],
            ["Image base", _code(meta["imagebase"])],
        ],
    )
    if data["functions"]:
        out += [f"## Functions ({len(data['functions'])})", ""]
        out += _table(
            ["Address", "Name", "In IDA", "Mark", "Note"],
            [
                [
                    _code(r["address"]),
                    _code(r["name"]),
                    _code(r["original"]) if r["renamed"] else "",
                    ", ".join(filter(None, ["bookmark" if r["bookmark"] else "", r["color"] or ""])),
                    _cell(r["comment"]),
                ]
                for r in data["functions"]
            ],
        )
    if data["inside"]:
        out += [f"## Comments in code ({len(data['inside'])})", ""]
        out += _table(
            ["Address", "Function", "Note"],
            [
                [
                    _code(r["address"]),
                    _code(labels[r["function"]]) if r["function"] else "",
                    _cell(r["comment"] or r["name"] or r["color"] or "bookmark"),
                ]
                for r in data["inside"]
            ],
        )
    if data["variables"]:
        out += [f"## Variable names ({len(data['variables'])})", ""]
        out += _table(
            ["Function", "In IDA", "Name"],
            [
                [_code(labels.get(v["function"], v["function"])), _code(v["original"]), _code(v["name"])]
                for v in data["variables"]
            ],
        )
    types = data["types"]
    if types:
        out += ["## Types", ""]
        if types.get("declarations", "").strip():
            text = types["declarations"].strip("\n")
            fence = "`" * max(3, max((len(run) for run in re.findall("`+", text)), default=0) + 1)
            out += [f"{fence}c", text, fence, ""]
        rows = [[_code(labels.get(a, a)), "", _code(t)] for a, t in types.get("functions", {}).items()] + [
            [_code(labels.get(a, a)), _code(name), _code(entry["type"])]
            for a, items in types.get("variables", {}).items()
            for name, entry in items.items()
        ]
        if rows:
            out += _table(["Function", "Variable", "Type"], rows)
    if data["patches"]:
        out += [f"## Patches ({len(data['patches'])})", ""]
        out += _table(
            ["Offset", "Address", "Section", "Original", "Patched"],
            [
                [
                    _code(p["offset"]),
                    _code(p["address"]) if p["address"] else "",
                    _cell(p["section"] or ""),
                    _code(_short(p["original"])),
                    _code(_short(p["bytes"])),
                ]
                for p in data["patches"]
            ],
        )
    if len(out) <= 9:
        out += ["No notes yet.", ""]
    out += [
        "Names, comments, types and patches are the reader's own work in VERA, not results of the analysis.",
        "",
    ]
    return "\n".join(out)


SCRIPT = '''"""Notes from VERA for @NAME@. Open the same file in IDA, then File > Script file."""

import json

import ida_bytes
import ida_hexrays
import ida_kernwin
import ida_nalt
import ida_name
import ida_typeinf
import idc

# Set to True to write the patched bytes into this database as well.
APPLY_PATCHES = False
DATA = json.loads(@DATA@)

shift = ida_nalt.get_imagebase() - int(DATA["imagebase"], 16)
done, failed = 0, []


def at(address):
    return int(address, 16) + shift


def note(ok, what):
    global done
    if ok:
        done += 1
    else:
        failed.append(what)


def parse(text):
    info, til = ida_typeinf.tinfo_t(), ida_typeinf.get_idati()
    if ida_typeinf.parse_decl(info, til, text + ";", ida_typeinf.PT_SIL) is None and "(" in text:
        place = text.index("(")
        ida_typeinf.parse_decl(info, til, text[:place] + " f" + text[place:] + ";", ida_typeinf.PT_SIL)
    return info


digest = ida_nalt.retrieve_input_file_sha256()
if digest and digest.hex() != DATA["sha256"]:
    ida_kernwin.msg("VERA: this database was made from a different file. Check the result.\\n")
for address, name in DATA["names"]:
    note(ida_name.set_name(at(address), name, ida_name.SN_NOWARN), "name " + name)
for address, text, entry in DATA["comments"]:
    ok = idc.set_func_cmt(at(address), text, 1) if entry else idc.set_cmt(at(address), text, 1)
    note(ok, "comment at " + address)
for address, color, entry in DATA["colors"]:
    note(idc.set_color(at(address), idc.CIC_FUNC if entry else idc.CIC_ITEM, color) is not False, "colour at " + address)
if DATA["declarations"].strip():
    errors = ida_typeinf.parse_decls(ida_typeinf.get_idati(), DATA["declarations"], None, ida_typeinf.HTI_DCL)
    note(not errors, "type declarations")
for address, text in DATA["functions"]:
    info = parse(text)
    ok = info.is_func() and ida_typeinf.apply_tinfo(at(address), info, ida_typeinf.TINFO_DEFINITE)
    note(ok, "type at " + address)
if DATA["variables"] and ida_hexrays.init_hexrays_plugin():
    for address, original, name, text in DATA["variables"]:
        listing = ida_hexrays.decompile(at(address))
        found = [v for v in listing.lvars if v.name == original] if listing else []
        if len(found) != 1:
            note(False, original + " in " + address)
            continue
        saved, flags = ida_hexrays.lvar_saved_info_t(), 0
        saved.ll = found[0]
        if name:
            saved.name, flags = name, flags | ida_hexrays.MLI_NAME
        if text:
            saved.type, flags = parse(text), flags | ida_hexrays.MLI_TYPE
        note(ida_hexrays.modify_user_lvar_info(at(address), flags, saved), original + " in " + address)
    ida_hexrays.clear_cached_cfuncs()
if APPLY_PATCHES:
    for address, data in DATA["patches"]:
        ida_bytes.patch_bytes(at(address), bytes.fromhex(data))
        done += 1
ida_kernwin.msg("VERA: %d changes applied.%s\\n" % (done, " Not applied: " + ", ".join(failed) if failed else ""))
'''


def ida_script(data):
    types = data["types"]
    merged = {}
    for v in data["variables"]:
        merged.setdefault((v["function"], v["original"]), {})["name"] = v["name"]
    for address, items in types.get("variables", {}).items():
        for original, entry in items.items():
            merged.setdefault((address, original), {})["type"] = entry["type"]
    notes = data["functions"] + data["inside"]
    entries = {r["address"] for r in data["functions"]}
    payload = {
        "sha256": data["binary"]["sha256"],
        "imagebase": data["metadata"]["imagebase"],
        "names": [[r["address"], r["name"]] for r in notes if r["renamed"]],
        "comments": [[r["address"], r["comment"], r["address"] in entries] for r in notes if r["comment"]],
        "colors": [[r["address"], COLORS[r["color"]], r["address"] in entries] for r in notes if r["color"]],
        "declarations": types.get("declarations", ""),
        "functions": list(types.get("functions", {}).items()),
        "variables": [
            [address, original, entry.get("name"), entry.get("type")]
            for (address, original), entry in merged.items()
        ],
        "patches": [[p["address"], p["bytes"]] for p in data["patches"] if p["address"]],
    }
    title = re.sub(r"[^\w.+ -]", "_", data["binary"]["name"])
    # The payload is one quoted literal, so a hostile symbol name stays text.
    return SCRIPT.replace("@NAME@", title).replace("@DATA@", repr(json.dumps(payload)))
