"""Typed byte transforms, bijection checks, inverse composition and code generation."""

import z3
from vera.models import PipelineRequest, Transform

SCALAR = {"xor", "add", "sub", "not", "rol", "ror"}


def validate(operations: list[Transform], length=None):
    for step in operations:
        if step.op == "lookup" and (len(step.table) != 256 or sorted(step.table) != list(range(256))):
            raise ValueError(
                "Lookup table must contain every byte exactly once; repeated or missing outputs lose information."
            )
        if step.op == "permutation":
            if not step.table or sorted(step.table) != list(range(len(step.table))):
                raise ValueError("Permutation must be a bijection of indices 0..n-1.")
            if length is not None and len(step.table) != length:
                raise ValueError(f"Permutation requires {len(step.table)} bytes, received {length}.")


def invert(operations: list[Transform]):
    validate(operations)
    inverse = []
    for step in reversed(operations):
        op = {"add": "sub", "sub": "add", "rol": "ror", "ror": "rol"}.get(step.op, step.op)
        table = step.table.copy()
        if step.op in {"lookup", "permutation"}:
            for i, value in enumerate(step.table):
                table[value] = i
        inverse.append(Transform(op=op, value=step.value, table=table))
    return inverse


def scalar(value, step):
    key, rotation = step.value, step.value % 8
    return {
        "xor": lambda: value ^ key,
        "add": lambda: (value + key) & 255,
        "sub": lambda: (value - key) & 255,
        "not": lambda: value ^ 255,
        "rol": lambda: ((value << rotation) | (value >> ((8 - rotation) % 8))) & 255,
        "ror": lambda: ((value >> rotation) | (value << ((8 - rotation) % 8))) & 255,
    }[step.op]()


def apply(data: bytes, operations: list[Transform]):
    validate(operations, len(data))
    value = bytes(data)
    stages = []
    for step in operations:
        if step.op in SCALAR:
            value = bytes(scalar(x, step) for x in value)
        elif step.op == "reverse":
            value = value[::-1]
        elif step.op == "lookup":
            value = bytes(step.table[x] for x in value)
        elif step.op == "permutation":
            value = bytes(value[i] for i in step.table)
        stages.append(value.hex())
    return value, stages


def bitvector(value, step):
    key = z3.BitVecVal(step.value, 8)
    return {
        "xor": lambda: value ^ key,
        "add": lambda: value + key,
        "sub": lambda: value - key,
        "not": lambda: ~value,
        "rol": lambda: z3.RotateLeft(value, step.value % 8),
        "ror": lambda: z3.RotateRight(value, step.value % 8),
    }[step.op]()


def verify(operations):
    inverse = invert(operations)
    proofs = []
    for index, step in enumerate(operations):
        inv = inverse[-1 - index]
        if step.op in SCALAR:
            value = z3.BitVec(f"byte_{index}", 8)
            solver = z3.Solver()
            solver.set(timeout=500)
            solver.add(bitvector(bitvector(value, step), inv) != value)
            result = solver.check()
            if result != z3.unsat:
                raise ValueError(f"SMT could not prove step {index + 1}: {result}")
            proofs.append(
                {"step": index, "method": "Z3", "result": "proven", "domain": "all 256 byte values"}
            )
        else:
            proofs.append(
                {
                    "step": index,
                    "method": "bijection" if step.op != "reverse" else "involution",
                    "result": "proven",
                    "domain": "validated table indices" if step.table else "all buffer lengths",
                }
            )
    length = next((len(s.table) for s in operations if s.op == "permutation"), 256)
    test_data = bytes(i % 256 for i in range(length))
    encoded, _ = apply(test_data, operations)
    restored, _ = apply(encoded, inverse)
    if restored != test_data:
        raise ValueError("Round-trip verification failed")
    return {
        "status": "proven",
        "proofs": proofs,
        "round_trip": True,
        "tested_bytes": length,
        "scope": "User-specified 8-bit pipeline. This does not prove equivalence to a binary function.",
    }


def generate(operations, language):
    validate(operations)
    lengths = {len(s.table) for s in operations if s.op == "permutation"}
    if len(lengths) > 1:
        raise ValueError("All permutations in a length-preserving pipeline must have the same length")
    if language == "python":
        lines = [
            "def vera_inverse(data: bytes) -> bytes:",
            '    """Inverse of the verified VERA byte pipeline."""',
            "    data = bytes(data)",
        ]
        if lengths:
            n = next(iter(lengths))
            lines += [f"    if len(data) != {n}:", f'        raise ValueError("Expected {n} bytes")']
        for step in operations:
            k, r = step.value, step.value % 8
            if step.op == "reverse":
                lines.append("    data = data[::-1]")
            elif step.op in {"lookup", "permutation"}:
                lines.append(f"    table = {step.table!r}")
                lines.append(
                    "    data = bytes(table[x] for x in data)"
                    if step.op == "lookup"
                    else "    data = bytes(data[i] for i in table)"
                )
            else:
                expr = {
                    "xor": f"x ^ {k}",
                    "add": f"(x + {k}) & 255",
                    "sub": f"(x - {k}) & 255",
                    "not": "x ^ 255",
                    "rol": f"((x << {r}) | (x >> {(8 - r) % 8})) & 255",
                    "ror": f"((x >> {r}) | (x << {(8 - r) % 8})) & 255",
                }[step.op]
                lines.append(f"    data = bytes({expr} for x in data)")
        return "\n".join(lines + ["    return data", ""])
    if language == "c":
        lines = [
            "#include <stdint.h>",
            "#include <stddef.h>",
            "#include <stdbool.h>",
            "",
            "bool vera_inverse(uint8_t *data, size_t n) {",
            "    if (!data && n) return false;",
        ]
        if lengths:
            lines.append(f"    if (n != {next(iter(lengths))}) return false;")
        for j, step in enumerate(operations):
            k, r = step.value, step.value % 8
            if step.op == "reverse":
                lines += [
                    "    for (size_t i = 0; i < n / 2; ++i) {",
                    "        uint8_t t = data[i]; data[i] = data[n-1-i]; data[n-1-i] = t;",
                    "    }",
                ]
            elif step.op in {"lookup", "permutation"}:
                typ = "uint8_t" if step.op == "lookup" else "size_t"
                lines.append(f"    static const {typ} table_{j}[] = {{{', '.join(map(str, step.table))}}};")
                if step.op == "lookup":
                    lines.append(f"    for (size_t i = 0; i < n; ++i) data[i] = table_{j}[data[i]];")
                else:
                    lines += [
                        f"    uint8_t temp_{j}[{len(step.table)}];",
                        f"    for (size_t i = 0; i < n; ++i) temp_{j}[i] = data[table_{j}[i]];",
                        f"    for (size_t i = 0; i < n; ++i) data[i] = temp_{j}[i];",
                    ]
            else:
                x = "(uint32_t)data[i]"
                expr = {
                    "xor": f"{x} ^ {k}u",
                    "add": f"{x} + {k}u",
                    "sub": f"{x} - {k}u",
                    "not": f"{x} ^ 255u",
                    "rol": f"({x} << {r}) | ({x} >> {(8 - r) % 8})",
                    "ror": f"({x} >> {r}) | ({x} << {(8 - r) % 8})",
                }[step.op]
                lines.append(f"    for (size_t i = 0; i < n; ++i) data[i] = (uint8_t)({expr});")
        return "\n".join(lines + ["    return true;", "}", ""])
    lines = [
        "pub fn vera_inverse(input: &[u8]) -> Result<Vec<u8>, &'static str> {",
        "    let mut data = input.to_vec();",
    ]
    if lengths:
        lines.append(f'    if data.len() != {next(iter(lengths))} {{ return Err("Invalid input length"); }}')
    for step in operations:
        k = step.value
        if step.op == "reverse":
            lines.append("    data.reverse();")
        elif step.op in {"lookup", "permutation"}:
            typ = "u8" if step.op == "lookup" else "usize"
            lines.append(f"    let table: [{typ}; {len(step.table)}] = {step.table!r};")
            lines.append(
                "    data = data.iter().map(|&x| table[x as usize]).collect();"
                if step.op == "lookup"
                else "    data = table.iter().map(|&i| data[i]).collect();"
            )
        else:
            expr = {
                "xor": f"x ^ {k}u8",
                "add": f"x.wrapping_add({k})",
                "sub": f"x.wrapping_sub({k})",
                "not": "!x",
                "rol": f"x.rotate_left({k % 8})",
                "ror": f"x.rotate_right({k % 8})",
            }[step.op]
            lines.append(f"    data = data.iter().map(|&x| {expr}).collect();")
    return "\n".join(lines + ["    Ok(data)", "}", ""])


def run_pipeline(request):
    request = PipelineRequest.model_validate(request)
    try:
        data = bytes.fromhex(request.data)
    except ValueError as exc:
        raise ValueError("Input must contain hexadecimal byte pairs, optionally separated by spaces") from exc
    validation = verify(request.operations)
    forward, stages = apply(data, request.operations)
    inverse = invert(request.operations)
    decoded, inverse_stages = apply(data, inverse)
    restored, _ = apply(forward, inverse)
    return {
        "forward": forward.hex(),
        "inverse": decoded.hex(),
        "stages": stages,
        "inverse_stages": inverse_stages,
        "inverse_operations": [s.model_dump() for s in inverse],
        "verification": validation,
        "input_round_trip": restored == data,
        "code": generate(inverse, request.language),
        "language": request.language,
    }
