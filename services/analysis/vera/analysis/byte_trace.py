"""Bounded High P-code byte expressions, independently checked against a pipeline.

Only a single variable leaf and constant arithmetic are accepted. LOAD is a
symbolic byte observation, never a claim about the original contents of memory.
"""

import z3

from vera.analysis.inverter import bitvector, run_pipeline
from vera.models import PipelineRequest, Transform


class ByteTrace:
    def __init__(self, detail, helpers=None, memory=False):
        self.detail, self.helpers, self.memory = detail, helpers or {}, memory
        self.variable = z3.BitVec("observed_byte", 8)
        self.source = None
        self.evidence = []
        self.active = set()
        self.visits = 0

    def record(self, detail, op):
        entry = {
            "function_address": detail["address"],
            "function_name": detail["name"],
            "operation_id": op["id"],
            "address": op["address"],
            "opcode": op["opcode"],
        }
        if entry not in self.evidence:
            self.evidence.append(entry)

    def walk(self, value, detail=None, binding=None):
        detail = detail or self.detail
        self.visits += 1
        key = (detail["address"], value["id"])
        if self.visits > 256 or key in self.active:
            raise ValueError("Cyclic or oversized value chain (256-node budget)")
        width = value["size"] * 8
        if width < 8 or width > 64:
            raise ValueError("Only integer widths from 8 to 64 bits are supported")
        if value.get("constant") is not None:
            raise ValueError("A constant value has no invertible byte input")
        self.active.add(key)
        try:
            by_output = {op["output"]["id"]: op for op in detail["operations"] if op["output"]}
            op = by_output.get(value["id"])
            if not op:
                params = detail.get("parameters", [])
                if width != 8 or value.get("parameter_index") not in {p["index"] for p in params}:
                    raise ValueError("Value does not resolve to a recovered byte parameter or byte load")
                if binding is not None:
                    return binding
                if self.memory:
                    raise ValueError("Stored value comes from a parameter, not a byte loaded from a buffer")
                self.source = {"kind": "parameter", "value": value, "function_address": detail["address"]}
                return self.variable, []
            self.record(detail, op)
            code, inputs = op["opcode"], op["inputs"]
            if code == "LOAD" and self.memory and detail is self.detail:
                if width != 8 or len(inputs) != 2:
                    raise ValueError("Buffer recovery requires a one-byte LOAD")
                self.source = {"kind": "load", "operation": op, "function_address": detail["address"]}
                return self.variable, []
            if code == "CALL" and self.memory and detail is self.detail:
                callee = op.get("callee")
                helper = self.helpers.get(callee["address"]) if callee and not callee["external"] else None
                if not helper:
                    raise ValueError("Direct scalar helper body is unavailable; no call result was assumed")
                returned = scalar_return(helper)
                if len(inputs) != 2 or width != 8 or inputs[1]["size"] != 1:
                    raise ValueError("Scalar helpers require exactly one byte argument and a byte result")
                argument = self.walk(inputs[1], detail, binding)
                self.record(helper, returned)
                return self.walk(returned["inputs"][1], helper, argument)
            if code in {"COPY", "CAST", "INT_ZEXT", "INT_SEXT", "INT_NEGATE", "INT_2COMP", "SUBPIECE"}:
                if len(inputs) != (2 if code == "SUBPIECE" else 1):
                    raise ValueError(f"Malformed {code} operands")
                source, chain = self.walk(inputs[0], detail, binding)
                bits = source.size()
                if code in {"COPY", "CAST"} and width == bits:
                    return source, chain
                if code in {"INT_ZEXT", "INT_SEXT"} and width > bits:
                    extend = z3.ZeroExt if code == "INT_ZEXT" else z3.SignExt
                    return extend(width - bits, source), chain
                if code == "SUBPIECE" and inputs[1].get("constant") is not None:
                    if int(inputs[1]["constant"], 16) == 0 and width <= bits:
                        return z3.Extract(width - 1, 0, source), chain
                if code == "INT_NEGATE" and width == bits:
                    return ~source, chain + [Transform(op="not")]
                if code == "INT_2COMP" and width == bits:
                    return -source, chain + [Transform(op="not"), Transform(op="add", value=1)]
                raise ValueError(f"Unsupported width or truncation for {code}")
            if code in {"INT_XOR", "INT_ADD", "INT_SUB"} and len(inputs) == 2:
                left, right = inputs
                constant_left = left.get("constant") is not None
                variable, constant = (right, left) if constant_left else (left, right)
                if constant.get("constant") is None:
                    raise ValueError(
                        "A variable key or multiple byte inputs cannot be inverted as a constant-key pipeline"
                    )
                source, chain = self.walk(variable, detail, binding)
                if source.size() != width or constant["size"] * 8 != width:
                    raise ValueError("Arithmetic operand widths do not match")
                integer = int(constant["constant"], 16)
                k = z3.BitVecVal(integer, width)
                step = {"INT_XOR": "xor", "INT_ADD": "add", "INT_SUB": "sub"}[code]
                if code == "INT_SUB" and constant_left:
                    return k - source, chain + [
                        Transform(op="not"),
                        Transform(op="add", value=(integer + 1) & 255),
                    ]
                expr = {
                    "INT_XOR": lambda: source ^ k,
                    "INT_ADD": lambda: source + k,
                    "INT_SUB": lambda: source - k,
                }[code]()
                return expr, chain + [Transform(op=step, value=integer & 255)]
            raise ValueError(f"{code} is not a supported reversible byte operation; no inverse was asserted")
        finally:
            self.active.remove(key)

    def recover(self, value):
        actual, chain = self.walk(value)
        if actual.size() != 8 or not chain or len(chain) > 64 or self.source is None:
            raise ValueError("Recovery requires a nonempty byte transformation of at most 64 steps")
        proposed = self.variable
        for step in chain:
            proposed = bitvector(proposed, step)
        solver = z3.Solver()
        solver.set(timeout=1000)
        solver.add(actual != proposed)
        if solver.check() != z3.unsat:
            raise ValueError("SMT could not prove the recovered pipeline matches the High P-code expression")
        verified = run_pipeline(PipelineRequest(operations=chain, data=bytes(range(256)).hex()))
        expression = "x"
        for step in chain:
            expression = (
                f"~({expression})"
                if step.op == "not"
                else f"({expression} { {'xor': '^', 'add': '+', 'sub': '-'}[step.op] } 0x{step.value:02x})"
            )
        return {
            "width": 8,
            "operations": [s.model_dump() for s in chain],
            "expression": f"({expression} & 0xff)",
            "evidence": list(reversed(self.evidence)),
            "original_addresses": list(dict.fromkeys(e["address"] for e in reversed(self.evidence))),
            "mapping_verification": {
                "status": "proven",
                "method": "Z3",
                "domain": "all 256 byte values",
                "scope": "Recovered pipeline equals the selected High P-code value expression, with the input byte treated symbolically. Control flow and memory contents are outside this proof.",
            },
            "verification": verified["verification"],
            "inverse_code": verified["code"],
        }


def scalar_return(detail):
    if len(detail["operations"]) > 256:
        raise ValueError("Scalar helper exceeds the 256-operation budget")
    allowed = {
        "COPY",
        "CAST",
        "INT_ZEXT",
        "INT_SEXT",
        "SUBPIECE",
        "INT_NEGATE",
        "INT_2COMP",
        "INT_XOR",
        "INT_ADD",
        "INT_SUB",
        "RETURN",
    }
    if any(op["opcode"] not in allowed for op in detail["operations"]):
        raise ValueError(
            "Scalar recovery requires a pure straight-line function without memory effects or calls"
        )
    params = detail.get("parameters", [])
    if len(params) != 1 or params[0]["size"] != 1:
        raise ValueError("Scalar recovery requires exactly one recovered byte parameter")
    returns = [op for op in detail["operations"] if op["opcode"] == "RETURN"]
    if len(returns) != 1 or len(returns[0]["inputs"]) != 2 or returns[0]["inputs"][1]["size"] != 1:
        raise ValueError("Recovery requires one byte return")
    if len(detail["cfg"]["nodes"]) != 1 or detail["cfg"]["edges"]:
        raise ValueError("Scalar helper must have a single straight-line basic block")
    return returns[0]
