"""What obfuscation hides: longer expressions than needed, conditions that never change, dispatchers.

Rewrites and constant conditions are proven by Z3. Dispatchers are only a guess and say so.
Memory, calls and merges stay unknown values everywhere.
"""

import time

from .branches import constant_conditions, unreachable_blocks
from .dispatchers import find_dispatchers
from .expressions import Reader, definitions
from .rewrites import shorter

MAX_OPERATIONS = 6000
SECONDS = 4.0


def analyze(detail):
    operations = detail.get("operations") or []
    limits = []
    if len(operations) > MAX_OPERATIONS:
        limits.append(f"Deobfuscation examined the first {MAX_OPERATIONS} of {len(operations)} operations.")
        operations = operations[:MAX_OPERATIONS]
    known = definitions(operations)
    reader = Reader(known)
    deadline = time.monotonic() + SECONDS

    rewrites = []
    for operation in operations:
        if time.monotonic() > deadline:
            limits.append("Deobfuscation time budget reached; later rewrites were not checked.")
            break
        if rewrite := shorter(operation, reader, deadline):
            rewrites.append(rewrite)

    cfg = detail.get("cfg") or {}
    conditions = constant_conditions(operations, cfg, reader, deadline, limits)
    return {
        "rewrites": rewrites,
        "opaque_predicates": conditions,
        "unreachable_blocks": unreachable_blocks(cfg, detail.get("address"), conditions),
        "state_machines": find_dispatchers(operations, cfg, known),
        "limits": limits,
    }
