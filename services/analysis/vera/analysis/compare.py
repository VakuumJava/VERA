"""Match functions between two analyzed binaries using their stored listings.

Identical pairs have equal bytes or equal normalized instructions. Every other
pair is a correspondence with a stated method and an instruction similarity.
Neither says that two functions behave the same.
"""

import hashlib
import re
import time
from collections import Counter, defaultdict
from pathlib import Path

from vera.analysis.preparation import detail_key, internal_functions
from vera.store.cache import ArtifactCache

FEATURE_KEY = "compare-features:v1"
LOAD_SECONDS = 11
FUZZY_SECONDS = 6
MAX_ROWS = 20000
MINIMUM_SIMILARITY = 0.55
_LABEL = re.compile(
    r"\b(loc|locret|sub|nullsub|off|qword|dword|word|byte|unk|asc|stru|jpt|def|xmmword|algn)_[0-9A-Fa-f]+\b"
)
_GENERATED = re.compile(r"^\.?(sub|nullsub|loc|j_sub|unknown_libname|start)_[0-9A-Fa-f]+$")


def normalized(text):
    """Drop layout-dependent labels and comments. Constants stay: a new constant is a change."""
    return _LABEL.sub(r"\1", text.split(";")[0]).replace("short ", "").replace("near ptr ", "").strip()


def _digest(value):
    return hashlib.sha256(value.encode()).hexdigest()[:24]


def _features(detail):
    lines = [normalized(i["text"]) for i in detail["instructions"]]
    calls = []
    for ref in detail["xrefs"]:
        if ref["direction"] == "outgoing" and ref["type"].endswith("CALL") and ref["to"] not in calls:
            calls.append(ref["to"])
    return {
        "bytes": _digest("".join(i["bytes"] for i in detail["instructions"])),
        "text": _digest("\n".join(lines)),
        "mnemonics": [i["mnemonic"].lower() for i in detail["instructions"]][:4000],
        "count": len(lines),
        "blocks": len(detail["cfg"]["nodes"]),
        "calls": calls[:200],
    }


def load_features(root, digest, summary):
    cache = ArtifactCache(Path(root))
    functions = internal_functions(summary)
    stored = cache.cached(digest, FEATURE_KEY)
    if isinstance(stored, dict) and stored.keys() == functions.keys():
        return stored, len(functions), len(functions)
    result = {}
    deadline = time.monotonic() + LOAD_SECONDS
    complete = True
    for address, function in functions.items():
        if time.monotonic() > deadline:
            complete = False
            break
        detail = cache.cached(digest, detail_key(address))
        result[address] = (
            {**_features(detail), "name": function["name"], "size": function["size"]}
            if detail
            else {"name": function["name"], "size": function["size"], "missing": True}
        )
    if complete:
        cache.cache(digest, FEATURE_KEY, result)
    return result, len(result), len(functions)


def _shingles(mnemonics):
    if len(mnemonics) < 3:
        return Counter(mnemonics)
    return Counter(zip(mnemonics, mnemonics[1:], mnemonics[2:]))


def similarity(left, right):
    """Shared instruction triplets over both functions, 0 to 1."""
    a, b = _shingles(left["mnemonics"]), _shingles(right["mnemonics"])
    total = sum(a.values()) + sum(b.values())
    return 2 * sum((a & b).values()) / total if total else 0.0


def match_functions(left, right):
    a = {k: v for k, v in left.items() if not v.get("missing")}
    b = {k: v for k, v in right.items() if not v.get("missing")}
    pairs = {}
    used = set()

    def link(x, y, method, ambiguous=False):
        pairs[x] = (y, method, ambiguous)
        used.add(y)

    def groups(items, key, taken):
        result = defaultdict(list)
        for address, features in items.items():
            if address not in taken and (value := key(features)) is not None:
                result[value].append(address)
        return result

    def unique(key, method):
        mine, theirs = groups(a, key, pairs), groups(b, key, used)
        for value, rows in mine.items():
            other = theirs.get(value, [])
            if len(rows) == len(other) == 1:
                link(rows[0], other[0], method)

    # A name from symbols survives edits. A generated sub_1234 is only an address.
    unique(lambda f: None if _GENERATED.match(f["name"]) else f["name"], "name")
    unique(lambda f: f["bytes"], "bytes")
    unique(lambda f: f["text"], "instructions")

    # Walk the call lists of confirmed pairs. Same position and a similar body is good evidence.
    for _ in range(12):
        before = len(pairs)
        for x, (y, _, _) in list(pairs.items()):
            mine = [c for c in a[x]["calls"] if c in a and c not in pairs]
            theirs = [c for c in b[y]["calls"] if c in b and c not in used]
            if len(mine) != len(theirs):
                continue
            for p, q in zip(mine, theirs):
                if p not in pairs and q not in used and similarity(a[p], b[q]) >= 0.4:
                    link(p, q, "callers")
        if len(pairs) == before:
            break

    # Repeated stubs with equal content are interchangeable. Pair them in address order and say so.
    mine, theirs = groups(a, lambda f: f["text"], pairs), groups(b, lambda f: f["text"], used)
    for value, rows in mine.items():
        for x, y in zip(rows, theirs.get(value, [])):
            link(x, y, "instructions", True)

    deadline = time.monotonic() + FUZZY_SECONDS
    rest = sorted((k for k in b if k not in used), key=lambda k: b[k]["count"])
    scored, finished = [], True
    for x in (k for k in a if k not in pairs):
        if a[x]["count"] < 6:
            continue
        for y in rest:
            if b[y]["count"] * 2 < a[x]["count"] or b[y]["count"] < 6:
                continue
            if b[y]["count"] > a[x]["count"] * 2:
                break
            value = similarity(a[x], b[y])
            if value >= MINIMUM_SIMILARITY:
                scored.append((value, x, y))
        if time.monotonic() > deadline:
            finished = False
            break
    for value, x, y in sorted(scored, key=lambda row: (-row[0], int(row[1], 16), int(row[2], 16))):
        if x not in pairs and y not in used:
            link(x, y, "similarity")
    return pairs, finished


def compare(root, left, right):
    a, loaded_a, total_a = load_features(root, left["digest"], left["summary"])
    b, loaded_b, total_b = load_features(root, right["digest"], right["summary"])
    pairs, finished = match_functions(a, b)

    def side(items, address):
        f = items[address]
        return {
            "address": address,
            "name": f["name"],
            "size": f["size"],
            "instructions": f.get("count"),
            "blocks": f.get("blocks"),
        }

    rows = []
    for x, (y, method, ambiguous) in pairs.items():
        same = a[x]["bytes"] == b[y]["bytes"] or a[x]["text"] == b[y]["text"]
        rows.append(
            {
                "status": "identical" if same else "changed",
                "left": side(a, x),
                "right": side(b, y),
                "similarity": 1.0 if same else min(0.999, round(similarity(a[x], b[y]), 3)),
                "method": method,
                "ambiguous": ambiguous,
            }
        )
    matched = {y for y, _, _ in pairs.values()}
    rows += [
        {
            "status": "removed",
            "left": side(a, k),
            "right": None,
            "similarity": None,
            "method": None,
            "ambiguous": False,
        }
        for k in a
        if k not in pairs
    ]
    rows += [
        {
            "status": "added",
            "left": None,
            "right": side(b, k),
            "similarity": None,
            "method": None,
            "ambiguous": False,
        }
        for k in b
        if k not in matched
    ]
    order = {"changed": 0, "added": 1, "removed": 2, "identical": 3}
    rows.sort(
        key=lambda r: (
            order[r["status"]],
            r["similarity"] or 0,
            int((r["left"] or r["right"])["address"], 16),
        )
    )
    counts = Counter(r["status"] for r in rows)
    limits = []
    if loaded_a < total_a or loaded_b < total_b:
        limits.append(
            f"Compared {loaded_a:,} of {total_a:,} and {loaded_b:,} of {total_b:,} functions within the time budget."
        )
    if not finished:
        limits.append(
            "The similarity search stopped at its time budget. Some pairs may be listed as added or removed."
        )
    if len(rows) > MAX_ROWS:
        limits.append(f"Showing the first {MAX_ROWS:,} rows.")
    return {
        "rows": rows[:MAX_ROWS],
        "counts": {k: counts.get(k, 0) for k in order},
        "limits": limits,
        "method": "Stored listings only. Similarity counts shared instruction triplets and does not prove equal behavior.",
    }
