"""Shorter expressions that are proven to give the same value."""

import random
import time

from .expressions import Expr, constant, cost, render
from .proofs import equivalent, simplified, to_z3

MAX_COST = 5
MAX_VARIABLES = 4
MAX_CONSTANTS = 4
MAX_PER_COST = 12_000
SAMPLES = 16

OPERATORS = {
    "not": lambda a: ~a,
    "neg": lambda a: -a,
    "add": lambda a, b: a + b,
    "sub": lambda a, b: a - b,
    "xor": lambda a, b: a ^ b,
    "and": lambda a, b: a & b,
    "or": lambda a, b: a | b,
    "mul": lambda a, b: a * b,
}
BINARY = ("add", "sub", "xor", "and", "or", "mul")


def shorter(operation, reader, deadline):
    original = reader.result(operation)
    if original is None or not original.args:
        return None
    meaning = to_z3(original)
    found = simplified(original)
    method = "Z3 bit-vector simplification"
    if found is None or not clearer(found, original) or not equivalent(meaning, to_z3(found)):
        found = search(original, meaning, deadline)
        method = "Z3 equivalence proof over a bounded expression search"
    if found is None or render(found) == render(original):
        return None
    return {
        "id": operation["id"],
        "address": operation["address"],
        "before": render(original),
        "after": render(found),
        "verification": "proven",
        "width": original.width,
        "method": method,
        "explanation": "Z3 proves both expressions equal for every input. "
        "Memory, calls and control flow are unchanged.",
        "assumptions": [
            "Operand widths and SSA definitions are those returned by Hex-Rays.",
            "Merges, memory reads and call results are opaque variables.",
            "This is a value rewrite, not an instruction patch.",
        ],
    }


def clearer(found, original):
    """Shorter, and without bit ranges that the original did not have: ``x & 0x10`` reads better than ``x[4:4]``."""
    return cost(found) < cost(original) and not (kinds(found) - kinds(original)) & {"extract", "concat"}


def kinds(expr):
    return {expr.kind}.union(*map(kinds, expr.args))


def search(original, meaning, deadline):
    """Try every small expression over the same variables, cheapest first.

    Mixed arithmetic such as ``(x ^ y) + 2 * (x & y)`` is out of reach of the simplifier. Sample inputs
    pick the one candidate that behaves the same, and Z3 decides. The result has to be shorter by two
    steps at least, otherwise ``a + b + 1`` would turn into ``a - ~b``.
    """
    atoms = leaves(original)
    if atoms is None:
        return None
    samples = sample_inputs([atom.value for atom in atoms if atom.kind == "var"], original.width)
    expected = outputs(original, samples)
    for candidate, results in candidates(atoms, samples, min(MAX_COST, cost(original) - 2)):
        if results == expected:
            return candidate if equivalent(meaning, to_z3(candidate)) else None
        if time.monotonic() > deadline:
            return None
    return None


def leaves(expr):
    """The variables and constants of a plain arithmetic expression, or None for any other."""
    found, constants = {}, {}
    stack = [expr]
    while stack:
        item = stack.pop()
        if item.width != expr.width or item.kind not in {"var", "const", *OPERATORS}:
            return None
        if item.kind == "var":
            found[item] = None
        elif item.kind == "const":
            constants[item] = None
        stack.extend(reversed(item.args))
    if len(found) > MAX_VARIABLES:
        return None
    constants[constant(0, expr.width)] = None
    return [*found, *list(constants)[:MAX_CONSTANTS]]


def sample_inputs(names, width):
    generator = random.Random(0x5EED)
    same = [dict.fromkeys(names, value) for value in (0, 1, (1 << width) - 1)]
    mixed = [{name: generator.getrandbits(width) for name in names} for _ in range(SAMPLES - len(same))]
    return same + mixed


def outputs(expr, samples):
    if expr.kind == "const":
        return (expr.value,) * len(samples)
    if expr.kind == "var":
        return tuple(sample[expr.value] for sample in samples)
    return apply(expr.kind, expr.width, *(outputs(arg, samples) for arg in expr.args))


def apply(kind, width, *columns):
    mask, compute = (1 << width) - 1, OPERATORS[kind]
    return tuple([compute(*row) & mask for row in zip(*columns)])


def candidates(atoms, samples, highest):
    """Expressions with their results on the samples. One that behaves like an earlier one is left out."""
    width = atoms[0].width
    levels = {level: [] for level in range(1, highest + 1)}
    seen = set()
    for level in levels:
        for expr, results in combinations(levels, level, width) if level > 1 else first(atoms, samples):
            if results not in seen:
                seen.add(results)
                levels[level].append((expr, results))
                yield expr, results
            if len(levels[level]) == MAX_PER_COST:
                break


def first(atoms, samples):
    return [(atom, outputs(atom, samples)) for atom in atoms]


def combinations(levels, level, width):
    for child, results in levels[level - 1]:
        for kind in ("not", "neg"):
            yield Expr(kind, width, (child,)), apply(kind, width, results)
    for smaller in range(1, level - 1):
        for left, left_results in levels[smaller]:
            for right, right_results in levels[level - 1 - smaller]:
                for kind in BINARY:
                    yield Expr(kind, width, (left, right)), apply(kind, width, left_results, right_results)
