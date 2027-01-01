"""Recover byte LOAD → expression → STORE mappings, never whole-loop inverses."""

from collections import defaultdict, deque

from vera.analysis.byte_trace import ByteTrace
from vera.analysis.intelligence import control_edges


def pointer_description(value, detail):
    by_output = {op["output"]["id"]: op for op in detail["operations"] if op["output"]}
    pending, seen, parameters, unresolved = [value], set(), {}, set()
    while pending and len(seen) < 64:
        current = pending.pop()
        if current["id"] in seen:
            continue
        seen.add(current["id"])
        op = by_output.get(current["id"])
        if op:
            if op["opcode"] in {"LOAD", "CALL", "CALLIND", "CALLOTHER", "INDIRECT"}:
                unresolved.add(op["opcode"])
                continue
            if op["opcode"] == "MULTIEQUAL":
                unresolved.add("MULTIEQUAL")
            pending.extend(op["inputs"])
        elif current.get("parameter_index") is not None:
            parameters[current["parameter_index"]] = current["text"]
    if pending:
        unresolved.add("64-node address budget")
    return {
        "value_id": value["id"],
        "expression": value["text"],
        "parameter_dependencies": [{"index": k, "name": v} for k, v in sorted(parameters.items())],
        "unresolved": sorted(unresolved),
        "status": "observed",  # Parameter ancestry is not a proof of base+offset or equal indices.
    }


def cycle_blocks(cfg, block):
    forward, reverse = defaultdict(set), defaultdict(set)
    for edge in cfg["edges"]:
        forward[edge["source"]].add(edge["target"])
        reverse[edge["target"]].add(edge["source"])

    def reachable(graph):
        todo, seen = deque(graph[block]), set()
        while todo:
            node = todo.popleft()
            if node not in seen:
                seen.add(node)
                todo.extend(graph[node] - seen)
        return seen

    successors, predecessors = reachable(forward), reachable(reverse)
    return sorted(successors & predecessors) if block in successors else []


def recover_buffers(detail, details=None, failures=None):
    operations = detail["operations"]
    if len(operations) > 5000 or len(detail["cfg"]["nodes"]) > 500:
        raise ValueError("Buffer recovery exceeds the 5,000 operation / 500 block budget")
    stores = [op for op in operations if op["opcode"] == "STORE"]
    controls = control_edges(operations, detail["cfg"])
    candidates, rejected = [], []
    for store in stores[:32]:
        trace = ByteTrace(detail, details, memory=True)
        try:
            if len(store["inputs"]) != 3 or store["inputs"][2]["size"] != 1:
                raise ValueError("Only one-byte STORE values are supported")
            trace.record(detail, store)
            result = trace.recover(store["inputs"][2])
            load = trace.source["operation"]
            branches = {e["source"] for e in controls if e["target"] == store["id"]}
            predicates = []
            for branch in operations:
                if branch["id"] not in branches:
                    continue
                condition = branch["inputs"][-1]
                definition = next(
                    (o for o in operations if o["output"] and o["output"]["id"] == condition["id"]), None
                )
                predicates.append(
                    {
                        "operation_id": branch["id"],
                        "address": branch["address"],
                        "condition": condition["text"],
                        "definition": {
                            "opcode": definition["opcode"],
                            "inputs": [v["text"] for v in definition["inputs"]],
                        }
                        if definition
                        else None,
                    }
                )
            candidates.append(
                {
                    **result,
                    "id": store["id"],
                    "function_address": detail["address"],
                    "function_name": detail["name"],
                    "input": {
                        "address": load["address"],
                        "operation_id": load["id"],
                        "pointer": pointer_description(load["inputs"][1], detail),
                        "address_space": load["inputs"][0]["constant"],
                    },
                    "output": {
                        "address": store["address"],
                        "operation_id": store["id"],
                        "pointer": pointer_description(store["inputs"][1], detail),
                        "address_space": store["inputs"][0]["constant"],
                    },
                    "recognition": {
                        "status": "observed",
                        "scope": "One byte load-to-store value mapping in recovered High P-code",
                    },
                    "control": {
                        "cycle_blocks": cycle_blocks(detail["cfg"], store["block"]),
                        "predicates": predicates,
                        "iteration_count": None,
                    },
                    "assumptions": [
                        "The input is the byte observed at this LOAD, not necessarily an original input-buffer byte.",
                        "Loop bounds, iteration order, reachability, pointer equality and overlapping buffers are not proven. Applying this pipeline to a whole buffer requires reviewing them.",
                        "Other writes and external calls may affect memory. No independence between iterations is asserted.",
                        "Helpers are accepted only with one recovered byte argument and a pure, single-block return expression.",
                        "Mapping proof covers Hex-Rays microcode semantics and recovered call bindings, not independent machine-code equivalence.",
                    ],
                }
            )
        except ValueError as exc:
            rejected.append({"operation_id": store["id"], "address": store["address"], "reason": str(exc)})
    return {
        "address": detail["address"],
        "name": detail["name"],
        "candidates": candidates,
        "rejected": rejected,
        "stores_total": len(stores),
        "stores_examined": min(len(stores), 32),
        "truncated": len(stores) > 32,
        "helper_failures": failures or {},
        "limits": {"stores": 32, "value_nodes": 256, "pipeline_steps": 64, "helper_depth": 1},
        "scope": "Byte value mappings only; no whole-buffer algorithm equivalence is asserted.",
    }
