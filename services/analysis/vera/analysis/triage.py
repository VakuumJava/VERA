"""Local triage: which functions, constants, strings and imports deserve a first look.

The ranking counts features of the stored listings. It is a reading order, not
a verdict about what a function or program does.
"""

import mmap
import re
import time
from pathlib import Path

from vera.analysis.preparation import detail_key, internal_functions
from vera.analysis.signatures import SCALARS, tables
from vera.store.cache import ArtifactCache

SCAN_SECONDS = 14
MAX_FUNCTIONS = 4000
RUNTIME = re.compile(
    r"^\.?(_start|start|_init|_fini|init_proc|term_proc|frame_dummy|(de)?register_tm_clones|"
    r"__do_global_[cd]tors(_aux)?|__libc_csu_(init|fini)|_dl_relocate_static_pie|__x86\.get_pc_thunk.*|"
    r"__cxa_finalize|__gmon_start__|mainCRTStartup|WinMainCRTStartup|__tmainCRTStartup|_?pre_c?p?p?_?init|"
    r"__security_init_cookie|__report_gsfailure|atexit|__main)$"
)

CAPABILITIES = [
    (
        "Network",
        r"^(socket|connect|bind|listen|accept4?|send(to|msg)?|recv(from|msg)?|getaddrinfo|gethostby\w+|WSA\w+|Internet\w+|WinHttp\w+|Http(Open|Send)\w+|URLDownload\w+|curl_\w+|SSL_\w+)$",
    ),
    (
        "Processes",
        r"^(fork|vfork|exec[lv]p?e?|posix_spawnp?|system|popen|clone|CreateProcess\w*|ShellExecute\w*|WinExec|OpenProcess|TerminateProcess|CreateToolhelp32Snapshot|Process32\w+)$",
    ),
    (
        "Code injection",
        r"^(WriteProcessMemory|ReadProcessMemory|CreateRemoteThread(Ex)?|VirtualAllocEx|VirtualProtectEx|QueueUserAPC|NtUnmapViewOfSection|SetThreadContext|process_vm_(read|write)v)$",
    ),
    (
        "Executable memory",
        r"^(mprotect|mmap(64)?|VirtualAlloc|VirtualProtect|NtProtectVirtualMemory|memfd_create)$",
    ),
    (
        "Debugger checks",
        r"^(ptrace|IsDebuggerPresent|CheckRemoteDebuggerPresent|NtQueryInformationProcess|OutputDebugString[AW]|NtSetInformationThread)$",
    ),
    (
        "Dynamic loading",
        r"^(dlopen|dlsym|dlmopen|LoadLibrary\w*|GetProcAddress|LdrLoadDll|LdrGetProcedureAddress)$",
    ),
    ("Registry", r"^Reg(Open|Create|Set|Query|Delete|Enum)\w+$"),
    ("Persistence", r"^(CreateService[AW]|StartService\w*|SetWindowsHookEx[AW]|OpenSCManager[AW])$"),
    (
        "Cryptography",
        r"^(EVP_\w+|AES_\w+|SHA\d*_\w+|MD5_\w+|RC4\w*|RSA_\w+|Crypt(Encrypt|Decrypt|Acquire|Create|Hash|Derive|Import|Gen)\w*|BCrypt\w+|NCrypt\w+|gcry_\w+|crypt|crypto_\w+)$",
    ),
    (
        "Files",
        r"^(fopen(64)?|open(at)?(64)?|fwrite|fread|unlink(at)?|rename|remove|CreateFile\w*|WriteFile|ReadFile|DeleteFile\w*|CopyFile\w*|MoveFile\w*)$",
    ),
    (
        "Randomness",
        r"^(s?rand(om)?|rand_r|getrandom|arc4random\w*|RtlGenRandom|SystemFunction036|BCryptGenRandom|CryptGenRandom)$",
    ),
    (
        "Unchecked copies",
        r"^(gets|strcpy|strcat|sprintf|vsprintf|scanf|sscanf|lstrcpy[AW]|lstrcat[AW]|wcscpy|wcscat)$",
    ),
]
CAPABILITIES = [(name, re.compile(pattern)) for name, pattern in CAPABILITIES]

STRING_KINDS = [
    ("URL", re.compile(r"\b(?:https?|wss?|ftp|tcp|udp)://[^\s\"'<>]{3,}", re.I)),
    ("IPv4 address", re.compile(r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])")),
    ("Email address", re.compile(r"\b[\w.+-]{2,}@[\w-]+\.[a-z]{2,}\b", re.I)),
    ("Registry path", re.compile(r"\b(?:HKEY_\w+|HKLM|HKCU|SOFTWARE\\)[\\\w ]*", re.I)),
    ("Shell command", re.compile(r"(?:/bin/(?:ba|z|da)?sh\b|\bcmd(?:\.exe)? /c|\bpowershell\b|\bcurl |\bwget )", re.I)),
    ("Flag or secret wording", re.compile(r"(?:flag\{|ctf\{|\b(?:password|passwd|secret|license key|serial|api[_ -]?key|private key)\b)", re.I)),
    ("File path", re.compile(r"(?:^|\s)(?:/(?:etc|proc|dev|tmp|home|usr|var|sys)/[\w./-]+|[A-Z]:\\[\w\\. -]+)")),
    ("Filename", re.compile(r"^[\w-]{1,64}\.(?:txt|dat|bin|cfg|conf|ini|json|xml|key|pem|db|log|dll|exe|so|sh|bat|ps1)$", re.I)),
]  # fmt: skip

_NUMBER = re.compile(r"(?<![\w.])(?:0x([0-9a-f]{5,16})|([0-9][0-9a-f]{4,15})h)\b", re.I)
_ARITHMETIC = {"INT_XOR": 3, "INT_LEFT": 2, "INT_RIGHT": 2, "INT_SRIGHT": 1, "INT_ADD": 1, "INT_SUB": 1}


def _import_name(name):
    return re.sub(r"(@.*|^__imp_|^\.)", "", name)


def find_tables(data, sections):
    hits = []
    for name, family, variants in tables():
        for order, pattern in variants:
            position = data.find(pattern)
            while position != -1 and len(hits) < 200:
                section = next(
                    (
                        s
                        for s in sections
                        if int(s["offset"], 16) <= position < int(s["offset"], 16) + s["file_size"]
                    ),
                    None,
                )
                mapped = section if section and section["mapped"] else None
                hits.append(
                    {
                        "name": name,
                        "family": family,
                        "kind": "table",
                        "offset": hex(position),
                        "address": hex(int(mapped["address"], 16) + position - int(mapped["offset"], 16))
                        if mapped
                        else None,
                        "section": section["name"] if section else None,
                        "size": len(pattern),
                        "byte_order": order,
                        "function_address": None,
                        "function_name": None,
                    }
                )
                position = data.find(pattern, position + 1)
    return hits


def capabilities(imports):
    groups = []
    names = {_import_name(item["name"]): item["address"] for item in imports}
    for title, pattern in CAPABILITIES:
        found = sorted(name for name in names if pattern.match(name))
        if found:
            groups.append({"name": title, "imports": [{"name": n, "address": names[n]} for n in found]})
    return groups


def notable_strings(strings, limit=60):
    found = []
    seen = set()
    for item in strings:
        for kind, pattern in STRING_KINDS:
            match = pattern.search(item["value"])
            if not match:
                continue
            # Build paths in unmapped debug sections describe the compiler's machine, not the program.
            if item["address"] is None and kind in {"File path", "Filename"}:
                break
            key = (kind, item["value"])
            if key not in seen:
                seen.add(key)
                found.append({**item, "value": item["value"][:240], "kind": kind})
            break
        if len(found) >= limit:
            break
    order = {name: i for i, (name, _) in enumerate(STRING_KINDS)}
    return sorted(found, key=lambda s: order[s["kind"]])


def _loop_blocks(cfg):
    """Blocks inside a cycle. Uses real CFG edges, never source text."""
    follow: dict[str, list[str]] = {n["id"]: [] for n in cfg["nodes"]}
    before: dict[str, list[str]] = {n["id"]: [] for n in cfg["nodes"]}
    for edge in cfg["edges"]:
        if edge["source"] in follow and edge["target"] in follow:
            follow[edge["source"]].append(edge["target"])
            before[edge["target"]].append(edge["source"])
    order, seen = [], set()
    for root in follow:
        stack = [(root, iter(follow[root]))] if root not in seen else []
        seen.add(root)
        while stack:
            node, children = stack[-1]
            child = next((c for c in children if c not in seen), None)
            if child is None:
                order.append(node)
                stack.pop()
            else:
                seen.add(child)
                stack.append((child, iter(follow[child])))
    inside, assigned = set(), set()
    for root in reversed(order):
        if root in assigned:
            continue
        group, stack = [], [root]
        assigned.add(root)
        while stack:
            node = stack.pop()
            group.append(node)
            for parent in before[node]:
                if parent not in assigned:
                    assigned.add(parent)
                    stack.append(parent)
        if len(group) > 1 or root in follow[root]:
            inside.update(group)
    return inside


def function_features(detail, string_addresses):
    loops = _loop_blocks(detail["cfg"])
    mixing = xors = compares = 0
    evidence = None
    for op in detail["operations"]:
        code = op["opcode"]
        if op["block"] in loops and code in _ARITHMETIC:
            constant = any(v.get("constant") for v in op["inputs"])
            # Loop counters are INT_ADD by one. They say nothing about data mixing.
            if code in {"INT_ADD", "INT_SUB"} and not constant:
                continue
            if code in {"INT_ADD", "INT_SUB"} and any(
                v.get("constant") in {"0x1", "0x4", "0x8"} for v in op["inputs"]
            ):
                continue
            mixing += _ARITHMETIC[code]
            if code == "INT_XOR":
                xors += 1
                evidence = evidence or op["address"]
        elif code in {"INT_EQUAL", "INT_NOTEQUAL"} and any(
            v.get("constant") and v["size"] == 1 and v["constant"] != "0x0" for v in op["inputs"]
        ):
            compares += 1
    scalars = []
    for instruction in detail["instructions"]:
        for match in _NUMBER.finditer(instruction["text"]):
            value = int(match[1] or match[2], 16)
            if value in SCALARS:
                scalars.append((value, instruction["address"]))
    calls, strings, callers = {}, set(), set()
    for ref in detail["xrefs"]:
        if ref["direction"] == "incoming":
            if ref["type"].endswith("CALL"):
                callers.add(ref["from"])
        elif ref["type"].endswith("CALL"):
            calls.setdefault(_import_name(ref["name"]), ref["from"])
        elif ref["to"] in string_addresses:
            strings.add(ref["to"])
    return {
        "loops": len(loops),
        "mixing": mixing,
        "xors": xors,
        "compares": compares,
        "scalars": scalars,
        "calls": calls,
        "strings": strings,
        "callers": len(callers),
        "evidence": evidence,
    }


def rank(function, features):
    """Return (score, reasons). Every reason is a count the user can check in the listing."""
    score, reasons = 0.0, []
    if features["xors"]:
        n = features["xors"]
        score += min(30, 14 + 4 * n)
        reasons.append({"text": f"{n} XOR in a loop", "address": features["evidence"]})
    elif features["mixing"] >= 4:
        score += min(18, features["mixing"])
        reasons.append({"text": "Shift or add arithmetic in a loop", "address": None})
    if features["compares"] >= 4:
        score += min(26, 8 + features["compares"])
        reasons.append({"text": f"{features['compares']} byte comparisons with constants", "address": None})
    # A constant loaded at several addresses is still one observation.
    first = {}
    for value, address in features["scalars"]:
        first.setdefault(SCALARS[value][0], address)
    for name, address in list(first.items())[:3]:
        score += 16
        reasons.append({"text": name, "address": address})
    for title, pattern in CAPABILITIES:
        used = [n for n in features["calls"] if pattern.match(n)]
        if used and title != "Files":
            score += 7
            reasons.append(
                {"text": f"{title}: {', '.join(sorted(used)[:3])}", "address": features["calls"][used[0]]}
            )
        elif used:
            score += 4
            reasons.append(
                {"text": f"Files: {', '.join(sorted(used)[:3])}", "address": features["calls"][used[0]]}
            )
    if features["strings"]:
        n = len(features["strings"])
        score += min(8, 2 + n)
        reasons.append({"text": f"{n} referenced string{'s' if n != 1 else ''}", "address": None})
    if re.fullmatch(r"_?w?(Win)?main", function["name"], re.I):
        score += 12
        reasons.insert(0, {"text": "Program entry symbol", "address": None})
    return round(score, 1), reasons


def triage(path, root, digest, metadata, summary):
    source = Path(path)
    with source.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        constants = find_tables(data, metadata["sections"])
    cache = ArtifactCache(Path(root))
    strings = {s["address"] for s in metadata["strings"] if s["address"]}
    functions = internal_functions(summary) if summary else {}
    ranked, scanned = [], 0
    deadline = time.monotonic() + SCAN_SECONDS
    seen_scalars = set()
    # Large entries carry more evidence. A bounded pass should not stop at the first PLT stubs.
    ordered = sorted(functions.values(), key=lambda f: -f["size"])
    for function in ordered[:MAX_FUNCTIONS]:
        if time.monotonic() > deadline:
            break
        detail = cache.cached(digest, detail_key(function["address"]))
        scanned += 1
        if not detail or RUNTIME.match(function["name"]):
            continue
        features = function_features(detail, strings)
        for value, address in features["scalars"]:
            if (value, function["address"]) in seen_scalars or len(constants) >= 400:
                continue
            seen_scalars.add((value, function["address"]))
            constants.append(
                {
                    "name": SCALARS[value][0],
                    "family": SCALARS[value][1],
                    "kind": "operand",
                    "offset": None,
                    "address": address,
                    "section": None,
                    "size": (value.bit_length() + 7) // 8,
                    "byte_order": None,
                    "value": hex(value),
                    "function_address": function["address"],
                    "function_name": function["name"],
                }
            )
        score, reasons = rank(function, features)
        if score > 0:
            ranked.append(
                {
                    "address": function["address"],
                    "name": function["name"],
                    "size": function["size"],
                    "callers": features["callers"],
                    "score": score,
                    "reasons": reasons[:4],
                }
            )
    ranked.sort(key=lambda f: (-f["score"], int(f["address"], 16)))
    return {
        "functions": ranked[:12],
        "constants": constants,
        "capabilities": capabilities(metadata["imports"]),
        "strings": notable_strings(metadata["strings"]),
        "scanned": scanned,
        "total": len(functions),
        "method": "Counts from local listings and exact byte matches. A suggested reading order, not a verdict.",
    }
