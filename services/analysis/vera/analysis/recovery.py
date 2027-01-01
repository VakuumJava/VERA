"""Recover and verify a pure scalar High P-code return expression."""

from vera.analysis.byte_trace import ByteTrace, scalar_return


def recover_scalar(detail):
    returned = scalar_return(detail)
    trace = ByteTrace(detail)
    trace.record(detail, returned)
    result = trace.recover(returned["inputs"][1])
    return {
        **result,
        "address": detail["address"],
        "input": trace.source["value"]["text"],
        "explanation": "Z3 proves the recovered byte pipeline equals the High P-code return expression. Its inverse is checked independently for all 256 byte values.",
        "assumptions": [
            "Function-local straight-line scalar model; no loads, stores, calls or conditional branches.",
            "Widths, parameter binding and def-use relationships come from Hex-Rays microcode.",
            "The proof covers recovered microcode, not an independent verification of Hex-Rays' lifting.",
        ],
        "scope": "scalar return transformation",
    }
