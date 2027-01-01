"""Bounded, call-site-separated SSA slices. Unknown effects are never pruned.

This is a may-depend analysis over Hex-Rays' recovered prototypes. It does not
prove memory disjointness, termination, or the behavior of external code.
"""

from collections import defaultdict, deque

from vera.analysis.intelligence import control_edges, SIDE_EFFECTS

MAX_OPERATIONS = 20000
MAX_EDGES = 100000
MAX_CONTEXTS = 32
SCALAR_OPS = {
    "COPY",
    "CAST",
    "INT_ADD",
    "INT_SUB",
    "INT_MULT",
    "INT_XOR",
    "INT_AND",
    "INT_OR",
    "INT_NEGATE",
    "INT_2COMP",
    "INT_LEFT",
    "INT_RIGHT",
    "INT_SRIGHT",
    "INT_ZEXT",
    "INT_SEXT",
    "INT_EQUAL",
    "INT_NOTEQUAL",
    "INT_LESS",
    "INT_SLESS",
    "INT_LESSEQUAL",
    "INT_SLESSEQUAL",
    "INT_CARRY",
    "INT_SCARRY",
    "INT_SBORROW",
    "BOOL_NEGATE",
    "BOOL_AND",
    "BOOL_OR",
    "BOOL_XOR",
    "SUBPIECE",
    "PIECE",
    "MULTIEQUAL",
    "CBRANCH",
    "BRANCH",
    "RETURN",
    "POPCOUNT",
    "LZCOUNT",
}


async def collect_callees(root, load, max_depth=3, max_functions=12):
    """Load each body once from the cache or the open IDA session, bounded by caller depth."""
    details, failures = {root["address"]: root}, {}
    queue = deque([(root, 0)])
    total = len(root["operations"])
    while queue:
        current, depth = queue.popleft()
        if depth >= max_depth:
            continue
        for op in current["operations"]:
            callee = op.get("callee")
            if op["opcode"] != "CALL" or not callee or callee["external"]:
                continue
            address = callee["address"]
            if address in details or address in failures:
                continue
            if len(details) >= max_functions:
                failures[address] = "Function budget reached"
                continue
            try:
                body = await load(address)
            except (RuntimeError, ValueError) as exc:
                failures[address] = f"Body unavailable: {str(exc)[:200]}"
                continue
            if total + len(body["operations"]) > MAX_OPERATIONS:
                failures[address] = "Operation budget reached"
                continue
            total += len(body["operations"])
            details[address] = body
            queue.append((body, depth + 1))
    return {"details": details, "failures": failures}


def _acyclic(cfg):
    successors = defaultdict(list)
    indegrees = {n["id"]: 0 for n in cfg["nodes"]}
    for edge in cfg["edges"]:
        if edge["source"] in indegrees and edge["target"] in indegrees:
            successors[edge["source"]].append(edge["target"])
            indegrees[edge["target"]] += 1
    queue = deque(n for n, degree in indegrees.items() if not degree)
    visited = 0
    while queue:
        node = queue.popleft()
        visited += 1
        for target in successors[node]:
            indegrees[target] -= 1
            if not indegrees[target]:
                queue.append(target)
    return visited == len(indegrees)


def slice_callees(details, root_address, target, direction="backward", max_depth=3, failures=None):
    if direction not in {"backward", "forward"}:
        raise ValueError("Invalid slice direction")
    failures = failures or {}
    root = details[root_address]
    if target not in {op["id"] for op in root["operations"]}:
        raise ValueError("Select an existing High P-code operation")
    contexts, boundaries = [], []
    operation_count = 0

    def expand(body, chain, depth, parent=None, call=None):
        nonlocal operation_count
        if len(body["operations"]) > 5000 or len(body["cfg"]["nodes"]) > 500:
            raise ValueError("A function exceeds the 5,000 operation / 500 block slice budget")
        operation_count += len(body["operations"]) + len(body.get("parameters", []))
        if operation_count > MAX_OPERATIONS:
            raise ValueError("Call-site expansion exceeds the 20,000 operation budget")
        ctx = {"id": f"c{len(contexts)}", "body": body, "children": {}, "parent": parent, "call": call}
        contexts.append(ctx)
        for op in body["operations"]:
            if op["opcode"] not in {"CALL", "CALLIND", "CALLOTHER"}:
                continue
            callee = op.get("callee")
            reason = None
            if not callee:
                reason = "Indirect or unresolved call; arguments and memory effects remain unknown"
            elif callee["external"]:
                reason = "External function; implementation and memory effects are not modeled"
            elif callee["address"] in chain:
                reason = "Recursive call boundary"
            elif depth >= max_depth:
                reason = "Call-depth budget reached"
            elif len(contexts) >= MAX_CONTEXTS:
                reason = "32 call-site context budget reached"
            elif callee["address"] not in details:
                reason = failures.get(callee["address"], "Function body was not loaded")
            else:
                child = details[callee["address"]]
                slots = {p["index"] for p in child.get("parameters", [])}
                if slots != set(range(len(slots))) or len(op["inputs"]) - 1 != len(slots):
                    reason = "Recovered caller/callee argument counts disagree"
                else:
                    ctx["children"][op["id"]] = expand(child, chain | {callee["address"]}, depth + 1, ctx, op)
            if reason:
                boundaries.append(
                    {
                        "operation_id": f"{ctx['id']}|{op['id']}",
                        "address": op["address"],
                        "function_address": body["address"],
                        "function_name": body["name"],
                        "callee": callee["name"] if callee else op["opcode"],
                        "reason": reason,
                    }
                )
        # Only a closed, acyclic, scalar-only body can be removed from the
        # possible-memory relation. Any unclassified leaf/call retains it.
        producers = {o["output"]["id"] for o in body["operations"] if o["output"]}
        parameter_slots = {p["index"] for p in body.get("parameters", [])}
        scalar = _acyclic(body["cfg"]) and any(o["opcode"] == "RETURN" for o in body["operations"])
        for op in body["operations"]:
            if op["opcode"] == "CALL":
                scalar &= bool(ctx["children"].get(op["id"], {}).get("scalar_only"))
            else:
                scalar &= op["opcode"] in SCALAR_OPS
            inputs = (
                op["inputs"][1:] if op["opcode"] in {"CALL", "RETURN", "BRANCH", "CBRANCH"} else op["inputs"]
            )
            for operand in inputs:
                scalar &= (
                    operand["constant"] is not None
                    or operand["id"] in producers
                    or operand.get("parameter_index") in parameter_slots
                )
        ctx["scalar_only"] = bool(scalar)
        return ctx

    expand(root, {root_address}, 0)
    nodes, edges, seen_edges = {}, [], set()

    def edge(source, target, kind, variable=""):
        key = (source, target, kind)
        if key in seen_edges or source == target:
            return
        if len(edges) >= MAX_EDGES:
            raise ValueError("Interprocedural dependencies exceed the 100,000 edge budget")
        seen_edges.add(key)
        edges.append({"source": source, "target": target, "kind": kind, "variable": variable})

    def key(ctx, local):
        return f"{ctx['id']}|{local}"

    def source(ctx, operand):
        definition = ctx["producers"].get(operand["id"])
        if definition:
            return key(ctx, definition)
        index = operand.get("parameter_index")
        if index in ctx["parameters"]:
            return key(ctx, f"parameter:{index}")
        return None

    for ctx in contexts:
        body = ctx["body"]
        ctx["producers"] = {op["output"]["id"]: op["id"] for op in body["operations"] if op["output"]}
        ctx["parameters"] = {p["index"] for p in body.get("parameters", [])}
        for op in body["operations"]:
            node_id = key(ctx, op["id"])
            nodes[node_id] = {
                **op,
                "id": node_id,
                "original_id": op["id"],
                "function_address": body["address"],
                "function_name": body["name"],
                "context_id": ctx["id"],
                "synthetic": False,
            }
        for param in body.get("parameters", []):
            node_id = key(ctx, f"parameter:{param['index']}")
            nodes[node_id] = {
                "id": node_id,
                "original_id": None,
                "opcode": "PARAMETER",
                "block": "",
                "address": body["address"],
                "inputs": [],
                "output": None,
                "function_address": body["address"],
                "function_name": body["name"],
                "context_id": ctx["id"],
                "synthetic": True,
                "parameter": param,
            }
            if ctx["call"]:
                nodes[node_id]["binding"] = ctx["call"]["inputs"][param["index"] + 1]

    for ctx in contexts:
        body = ctx["body"]
        scalar_calls = {call for call, child in ctx["children"].items() if child["scalar_only"]}
        for op in body["operations"]:
            # Expanded calls receive dependencies from their actual return/effect
            # operations, rather than indiscriminately from every argument.
            if op["id"] not in scalar_calls:
                for operand in op["inputs"]:
                    origin = source(ctx, operand)
                    if origin:
                        edge(origin, key(ctx, op["id"]), "data", operand["text"])
        for control in control_edges(body["operations"], body["cfg"]):
            edge(key(ctx, control["source"]), key(ctx, control["target"]), "control", "branch condition")
        effects = [
            o for o in body["operations"] if o["opcode"] in SIDE_EFFECTS and o["id"] not in scalar_calls
        ]
        reads = [
            o
            for o in body["operations"]
            if o["opcode"] in {"LOAD", "CALL", "CALLIND", "CALLOTHER", "INDIRECT"}
            and o["id"] not in scalar_calls
        ]
        if len(effects) * len(reads) > MAX_EDGES:
            raise ValueError("Unresolved memory aliases exceed the 100,000 edge budget")
        for effect in effects:
            for read in reads:
                edge(
                    key(ctx, effect["id"]),
                    key(ctx, read["id"]),
                    "possible-memory",
                    "unresolved alias / effect",
                )
        if ctx["parent"]:
            caller, call = ctx["parent"], ctx["call"]
            # Pointer values alone do not carry the pointed-to memory contents.
            # Retain all ancestor effects, including through memory-free wrappers.
            ancestor, entering = caller, call
            while ancestor:
                pure_calls = {k for k, c in ancestor["children"].items() if c["scalar_only"]}
                effects_above = [
                    o
                    for o in ancestor["body"]["operations"]
                    if o["opcode"] in SIDE_EFFECTS and o["id"] not in pure_calls and o["id"] != entering["id"]
                ]
                if len(effects_above) * len(reads) > MAX_EDGES:
                    raise ValueError("Caller memory aliases exceed the edge budget")
                for effect in effects_above:
                    for read in reads:
                        edge(
                            key(ancestor, effect["id"]),
                            key(ctx, read["id"]),
                            "possible-memory",
                            "caller memory may reach callee",
                        )
                entering, ancestor = ancestor["call"], ancestor["parent"]
            for index in ctx["parameters"]:
                origin = source(caller, call["inputs"][index + 1])
                if origin:
                    edge(origin, key(ctx, f"parameter:{index}"), "argument", f"argument {index + 1}")
            # Execution of the callee is conditional on the call site being reached.
            for control in control_edges(caller["body"]["operations"], caller["body"]["cfg"]):
                if control["target"] == call["id"]:
                    for op in body["operations"]:
                        edge(
                            key(caller, control["source"]), key(ctx, op["id"]), "control", "caller condition"
                        )
            for op in body["operations"]:
                if op["opcode"] == "RETURN" or op in effects:
                    edge(
                        key(ctx, op["id"]),
                        key(caller, call["id"]),
                        "return" if op["opcode"] == "RETURN" else "call-effect",
                        "callee result / effect",
                    )

    adjacency = defaultdict(set)
    for link in edges:
        a, b = (
            (link["target"], link["source"]) if direction == "backward" else (link["source"], link["target"])
        )
        adjacency[a].add(b)
    start = key(contexts[0], target)
    selected, queue = {start}, deque([start])
    while queue:
        for node in adjacency[queue.popleft()]:
            if node not in selected:
                selected.add(node)
                queue.append(node)
    included = [node for node in nodes.values() if node["id"] in selected]
    selected_edges = [e for e in edges if e["source"] in selected and e["target"] in selected]
    summaries = []
    for ctx in contexts:
        members = [n for n in included if n["context_id"] == ctx["id"]]
        if not members:
            continue
        params = [n["parameter"] for n in members if n["synthetic"]]
        summaries.append(
            {
                "context_id": ctx["id"],
                "address": ctx["body"]["address"],
                "name": ctx["body"]["name"],
                "call_site": ctx["call"]["address"] if ctx["call"] else None,
                "caller_name": ctx["parent"]["body"]["name"] if ctx["parent"] else None,
                "included": len(members),
                "total": len(ctx["body"]["operations"]) + len(ctx["parameters"]),
                "parameters": params,
                "memory_effects": "none observed in closed scalar model"
                if ctx["scalar_only"]
                else "possible / unresolved",
            }
        )
    unresolved = [b for b in boundaries if b["operation_id"] in selected]
    return {
        "target": start,
        "root_address": root_address,
        "direction": direction,
        "operations": included,
        "edges": selected_edges,
        "addresses": sorted({o["address"] for o in included if not o["synthetic"]}, key=lambda a: int(a, 16)),
        "included": len(included),
        "total": len(nodes),
        "scope": "call-site-separated interprocedural SSA",
        "verification": "conservative",
        "functions": summaries,
        "boundaries": unresolved,
        "unknown_memory": any(o["opcode"] in {"LOAD", "STORE", "INDIRECT"} for o in included)
        or any(e["kind"] == "possible-memory" for e in selected_edges)
        or bool(unresolved),
        "budget": {"max_depth": max_depth, "contexts": len(contexts), "functions_loaded": len(details)},
        "assumptions": [
            "Direct callees are expanded per call site using Hex-Rays' recovered parameter positions and types.",
            "Memory aliases remain conservative; no disjoint-buffer or external-library behavior is assumed.",
            "External, indirect, recursive and budget-limited calls retain all argument and possible memory dependencies.",
            "This starts at the selected function; its callers and their prior global/memory effects are not expanded.",
            "Control dependence uses the recovered CFG. Termination, exceptions and asynchronous effects are not proven.",
            "Excluded operations are outside this bounded model, not globally irrelevant or safe to delete.",
            "PARAMETER rows are explicit synthetic bindings, not original machine instructions.",
        ],
    }
