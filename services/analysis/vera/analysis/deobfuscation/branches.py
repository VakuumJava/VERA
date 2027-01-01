"""Branches whose condition never changes, and the blocks nothing leads to without them."""

import time

from .expressions import integer, render
from .proofs import fixed_truth

MAX_BRANCHES = 1000


def successors(cfg):
    result = {node["id"]: [] for node in cfg.get("nodes", [])}
    for edge in cfg.get("edges", []):
        if edge["source"] in result and edge["target"] in result:
            result[edge["source"]].append(edge["target"])
    return result


def target_address(operand):
    """A jump target is written as ``ram:address:size``."""
    space, _, rest = (operand.get("id") or "").partition(":")
    return integer(rest.partition(":")[0]) if space == "ram" else None


def constant_conditions(operations, cfg, reader, deadline, limits):
    blocks = {integer(node["address"]): node["id"] for node in cfg.get("nodes", [])}
    following = successors(cfg)
    branches = [operation for operation in operations if operation.get("opcode") == "CBRANCH"]
    if len(branches) > MAX_BRANCHES:
        limits.append(f"Opaque-predicate scan stopped after {MAX_BRANCHES} branches.")
    found = []
    for operation in branches[:MAX_BRANCHES]:
        if time.monotonic() > deadline:
            limits.append("Deobfuscation time budget reached; later branches were not checked.")
            break
        inputs = operation.get("inputs") or []
        condition = reader.operand(inputs[1]) if len(inputs) > 1 else None
        outcome = condition and fixed_truth(condition)
        if not outcome:
            continue
        ways = following.get(operation.get("block"), [])
        target = blocks.get(target_address(inputs[0]))
        others = [block for block in ways if block != target]
        taken, dead = ("target" if outcome == "nonzero" else "fallthrough"), []
        if target in ways:
            taken, dead = (target, others) if outcome == "nonzero" else (others, [target])
        found.append(
            {
                "id": operation["id"],
                "address": operation["address"],
                "block": operation.get("block"),
                "condition": render(condition),
                "width": condition.width,
                "condition_value": outcome,
                "taken": taken,
                "dead_blocks": dead,
                "verification": "proven",
                "evidence": f"Z3 proves that this {condition.width}-bit condition is {outcome} for every input.",
                "explanation": "This branch always goes the same way. The other edge is never taken.",
                "assumptions": [
                    "Only integer operations and constants are followed. Memory, calls and merges are unknown.",
                    "Blocks are reachable or not according to the control flow found by IDA.",
                ],
            }
        )
    return found


def unreachable_blocks(cfg, entry_address, conditions):
    nodes = {node["id"]: node for node in cfg.get("nodes", [])}
    if not nodes:
        return []
    removed = {(item["block"], dead): item["address"] for item in conditions for dead in item["dead_blocks"]}
    following = successors(cfg)
    by_address = {integer(node["address"]): block for block, node in nodes.items()}
    entry = by_address.get(integer(entry_address), by_address[min(by_address)])

    reached, stack = {entry}, [entry]
    while stack:
        block = stack.pop()
        for target in following[block]:
            if target not in reached and (block, target) not in removed:
                reached.add(target)
                stack.append(target)

    cut = {dead: address for (_, dead), address in removed.items()}
    return [
        {
            "block": block,
            "address": node["address"],
            "end": node.get("end"),
            "instructions": len(node.get("instructions") or []),
            "reason": f"Only reachable through an opaque edge at {cut[block]}."
            if block in cut
            else "No path from the entry remains after proven opaque edges were removed.",
        }
        for block, node in nodes.items()
        if block not in reached
    ]
