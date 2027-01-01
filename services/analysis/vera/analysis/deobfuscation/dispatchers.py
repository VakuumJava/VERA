"""Loops driven by a state variable, as left behind by control-flow flattening. Always a guess."""

from .branches import successors
from .expressions import COMPARE, SYMBOL, integer

MIN_STATES = 3
MAX_TRANSITIONS = 24


def state_of(operand, known):
    """The constant an operand holds, directly or through one copy."""
    if operand.get("constant") is None:
        copy = known.get(operand.get("id")) or {}
        if copy.get("opcode") not in ("COPY", "CAST") or len(copy.get("inputs") or []) != 1:
            return None
        operand = copy["inputs"][0]
    return None if operand.get("constant") is None else integer(operand["constant"])


def comparisons(operations, known):
    """For each value, where it is compared with a constant."""
    result = {}
    for operation in operations:
        inputs = operation.get("inputs") or []
        if operation.get("opcode") not in COMPARE or len(inputs) != 2:
            continue
        for value, other in (inputs, reversed(inputs)):
            state = state_of(other, known)
            if state is not None:
                symbol = SYMBOL[COMPARE[operation["opcode"]]][0]
                result.setdefault(value.get("id"), []).append(
                    {"address": operation["address"], "operator": symbol, "value": hex(state)}
                )
                break
    return result


def in_loop(block, following):
    seen, stack = set(), list(following.get(block, []))
    while stack:
        current = stack.pop()
        if current == block:
            return True
        if current not in seen:
            seen.add(current)
            stack.extend(following[current])
    return False


def find_dispatchers(operations, cfg, known):
    following = successors(cfg)
    compared = comparisons(operations, known)
    found = []
    for merge in operations:
        output = merge.get("output")
        if merge.get("opcode") != "MULTIEQUAL" or not output:
            continue
        inputs = merge.get("inputs") or []
        states = [(state_of(operand, known), operand) for operand in inputs]
        states = [(state, operand) for state, operand in states if state is not None]
        values = sorted({state for state, _ in states})
        checks = compared.get(output["id"], [])
        if min(len(values), len(checks)) < MIN_STATES or not in_loop(merge.get("block"), following):
            continue
        names = [operand.get("text") for operand in inputs if operand.get("id") != output["id"]]
        origins = [(state, known.get(operand.get("id")) or merge) for state, operand in states]
        found.append(
            {
                "kind": "state-machine dispatcher",
                "block": merge["block"],
                "address": merge["address"],
                "variable": next(filter(None, names), None) or output.get("text") or output["id"],
                "states": [hex(value) for value in values],
                "comparisons": checks,
                "transitions": [
                    {"value": hex(state), "address": origin["address"], "block": origin.get("block")}
                    for state, origin in origins[:MAX_TRANSITIONS]
                ],
                "verification": "heuristic",
                "explanation": f"One value in a loop takes {len(values)} constant states and is compared "
                f"at {len(checks)} branches. This looks like a state machine. It can be an ordinary switch "
                "or flattened control flow.",
                "assumptions": [
                    "A heuristic pattern, not proof of obfuscation.",
                    "Only states in variables are seen, not states kept in memory.",
                ],
            }
        )
    return found
