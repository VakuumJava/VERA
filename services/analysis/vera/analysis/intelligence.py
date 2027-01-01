"""Conservative SSA analysis over real Hex-Rays microcode, never regex over C."""

from collections import defaultdict, deque

SCALAR = {
    "INT_XOR": "XOR",
    "INT_ADD": "ADD",
    "INT_SUB": "SUB",
    "INT_NEGATE": "NOT",
    "INT_LEFT": "shift left",
    "INT_RIGHT": "logical shift right",
    "INT_AND": "AND",
    "INT_OR": "OR",
}
SIDE_EFFECTS = {"STORE", "CALL", "CALLIND", "CALLOTHER", "INDIRECT"}


def dependency_edges(operations):
    producers = {op["output"]["id"]: op["id"] for op in operations if op["output"]}
    edges = []
    for op in operations:
        for operand in op["inputs"]:
            source = producers.get(operand["id"])
            if source:
                edges.append(
                    {"source": source, "target": op["id"], "kind": "data", "variable": operand["text"]}
                )
    return edges


def control_edges(operations, cfg):
    """Post-dominator fixed point, with a virtual exit. Non-terminating CFGs stay conservative."""
    nodes = {b["id"] for b in cfg["nodes"]}
    successors = {n: set() for n in nodes}
    for edge in cfg["edges"]:
        if edge["source"] in nodes and edge["target"] in nodes:
            successors[edge["source"]].add(edge["target"])
    exit_node = "__exit__"
    universe = nodes | {exit_node}
    for n in nodes:
        if not successors[n]:
            successors[n].add(exit_node)
    post = {n: set(universe) for n in nodes}
    post[exit_node] = {exit_node}
    for _ in range(len(nodes) + 2):
        changed = False
        for n in nodes:
            new = {n} | set.intersection(*(post[s] for s in successors[n]))
            if new != post[n]:
                post[n] = new
                changed = True
        if not changed:
            break
    branches = {op["block"]: op["id"] for op in operations if op["opcode"] == "CBRANCH"}
    edges = []
    for block, branch in branches.items():
        # Nodes on one successor's post-dominator chain, but not the branch's.
        controlled = set().union(*(post[s] for s in successors.get(block, set()))) - post.get(block, set())
        for op in operations:
            if op["block"] in controlled and op["id"] != branch:
                edges.append(
                    {"source": branch, "target": op["id"], "kind": "control", "variable": "branch condition"}
                )
    return edges


def slice_function(detail, target, direction="backward"):
    operations = detail["operations"]
    if len(operations) > 5000 or len(detail["cfg"]["nodes"]) > 500:
        raise ValueError("Slice exceeds the 5,000 operation / 500 block budget; select a smaller function.")
    by_id = {op["id"]: op for op in operations}
    if target not in by_id:
        raise ValueError("Select an existing High P-code operation")
    edges = dependency_edges(operations) + control_edges(operations, detail["cfg"])
    effects = [op for op in operations if op["opcode"] in SIDE_EFFECTS]
    reads = sum(op["opcode"] in {"LOAD", "CALL", "CALLIND", "INDIRECT"} for op in operations)
    if len(effects) * reads > 100000:
        raise ValueError("Unresolved memory aliases exceed the 100,000 edge budget.")
    # No unsound alias assumptions: every possible store/call can affect every load/call.
    for op in operations:
        if op["opcode"] in {"LOAD", "CALL", "CALLIND", "INDIRECT"}:
            for effect in effects:
                if effect["id"] != op["id"]:
                    edges.append(
                        {
                            "source": effect["id"],
                            "target": op["id"],
                            "kind": "possible-memory",
                            "variable": "unresolved alias / call effect",
                        }
                    )
    adjacency = defaultdict(set)
    for edge in edges:
        source, dest = (
            (edge["target"], edge["source"]) if direction == "backward" else (edge["source"], edge["target"])
        )
        adjacency[source].add(dest)
    queue, selected = deque([target]), {target}
    while queue:
        for node in adjacency[queue.popleft()]:
            if node not in selected:
                selected.add(node)
                queue.append(node)
    included = [op for op in operations if op["id"] in selected]
    uncertain = any(op["opcode"] in {"LOAD", *SIDE_EFFECTS} for op in included)
    return {
        "target": target,
        "direction": direction,
        "operations": included,
        "edges": [e for e in edges if e["source"] in selected and e["target"] in selected],
        "addresses": sorted({o["address"] for o in included}, key=lambda a: int(a, 16)),
        "included": len(selected),
        "total": len(operations),
        "scope": "intraprocedural SSA",
        "verification": "conservative" if uncertain else "SSA dependency closure",
        "assumptions": [
            "Function-local slice; callees are not expanded.",
            "All stores and unknown calls may alias memory reads.",
            "Excluded operations are outside this local slice, not globally irrelevant.",
            "Control dependencies use the extracted CFG; non-terminating paths are not proven.",
        ],
        "unknown_memory": uncertain,
    }


def analyze_function(detail):
    from vera.analysis.deobfuscation import analyze as analyze_deobfuscation

    findings = []
    for op in detail["operations"]:
        if op["opcode"] in SCALAR:
            width = op["output"]["size"] * 8 if op["output"] else None
            constants = [v["constant"] for v in op["inputs"] if v["constant"] is not None]
            findings.append(
                {
                    "id": op["id"],
                    "address": op["address"],
                    "operation": SCALAR[op["opcode"]],
                    "width": width,
                    "constants": constants,
                    "status": "observed",
                    "evidence": f"{op['opcode']} in High P-code at {op['address']}",
                    "explanation": f"{SCALAR[op['opcode']]} on a {width}-bit value"
                    + (f" with constant {', '.join(constants)}." if constants else "."),
                    "assumptions": "An observed arithmetic operation does not establish a cryptographic algorithm or buffer transformation.",
                }
            )
    report = analyze_deobfuscation(detail)
    simplifications = report["rewrites"]
    opaque = report["opaque_predicates"]
    unreachable = report["unreachable_blocks"]
    state_machines = report["state_machines"]
    return {
        "findings": findings,
        "simplifications": simplifications,
        "opaque_predicates": opaque,
        "unreachable_blocks": unreachable,
        "state_machines": state_machines,
        "limits": report["limits"],
        "data_flow": {"nodes": detail["operations"], "edges": dependency_edges(detail["operations"])},
        "explanation": f"{detail['name']} contains {len(detail['instructions'])} decoded instructions, "
        f"{len(detail['cfg']['nodes'])} basic blocks and {len(detail['operations'])} High P-code operations. "
        f"{len(findings)} arithmetic operations were observed; {len(simplifications)} local rewrites were proven; "
        f"{len(opaque)} opaque branches were proven and {len(unreachable)} blocks are unreachable after removing them. "
        f"{len(state_machines)} state-machine dispatcher candidates are heuristic. "
        "Buffer bounds, key provenance and interprocedural behavior require further analysis.",
        "source": "IDA Pro / Hex-Rays + Z3",
    }
