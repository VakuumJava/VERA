"""The bridge between VERA's expressions and Z3."""

from functools import reduce

import z3

from .expressions import Expr, constant

TIMEOUT = 250  # milliseconds for one question

TO_Z3 = {
    "not": lambda a: ~a,
    "neg": lambda a: -a,
    "add": lambda a, b: a + b,
    "sub": lambda a, b: a - b,
    "mul": lambda a, b: a * b,
    "xor": lambda a, b: a ^ b,
    "and": lambda a, b: a & b,
    "or": lambda a, b: a | b,
    "shl": lambda a, b: a << b,
    "lshr": z3.LShR,
    "ashr": lambda a, b: a >> b,
    "concat": z3.Concat,
}
CONDITION = {
    "eq": lambda a, b: a == b,
    "ne": lambda a, b: a != b,
    "ult": z3.ULT,
    "ule": z3.ULE,
    "ugt": z3.UGT,
    "uge": z3.UGE,
    "slt": lambda a, b: a < b,
    "sle": lambda a, b: a <= b,
    "sgt": lambda a, b: a > b,
    "sge": lambda a, b: a >= b,
}
FROM_Z3 = {
    **{"bvadd": "add", "bvsub": "sub", "bvmul": "mul", "bvxor": "xor", "bvand": "and", "bvor": "or"},
    **{"bvshl": "shl", "bvlshr": "lshr", "bvashr": "ashr", "bvnot": "not", "bvneg": "neg"},
}
CONDITION_FROM_Z3 = {"=": "eq", "bvule": "ule", "bvsle": "sle", "bvuge": "uge", "bvsge": "sge"}
OPPOSITE = {"eq": "ne", "ule": "ugt", "sle": "sgt", "uge": "ult", "sge": "slt"}


def to_z3(expr):
    if expr.kind == "var":
        return z3.BitVec(f"{expr.value}|{expr.width}", expr.width)
    if expr.kind == "const":
        return z3.BitVecVal(expr.value, expr.width)
    args = [to_z3(arg) for arg in expr.args]
    if expr.kind == "extract":
        return z3.Extract(expr.value + expr.width - 1, expr.value, args[0])
    if expr.kind in ("zext", "sext"):
        extend = z3.ZeroExt if expr.kind == "zext" else z3.SignExt
        return extend(expr.width - expr.args[0].width, args[0])
    if expr.kind in CONDITION:
        one, zero = z3.BitVecVal(1, expr.width), z3.BitVecVal(0, expr.width)
        return z3.If(CONDITION[expr.kind](*args), one, zero)
    if expr.kind in ("shl", "lshr", "ashr"):
        args[1] = resize(args[1], expr.width)
    return TO_Z3[expr.kind](*args)


def resize(value, width):
    extra = width - value.size()
    return z3.ZeroExt(extra, value) if extra > 0 else z3.Extract(width - 1, 0, value)


def from_z3(value, labels):
    """An expression for a simplified value, or None if it uses something VERA has no notation for.

    Z3 joins equal operators: ``a + b + c`` is one sum with three terms.
    """
    if z3.is_bv_value(value):
        return constant(value.as_long(), value.size())
    name, width = value.decl().name(), value.size()
    if z3.is_const(value):
        return Expr("var", width, value=name.rpartition("|")[0], label=labels[name])
    if name == "if":
        return comparison(value, labels)
    args = [from_z3(child, labels) for child in value.children()]
    if any(arg is None for arg in args):
        return None
    if name == "extract":
        return Expr("extract", width, tuple(args), value.params()[1])
    if name == "concat":
        if len(args) == 2 and args[0] == constant(0, args[0].width):
            return Expr("zext", width, (args[1],))
        return Expr("concat", width, tuple(args))
    if name == "bvadd":
        return total(args, width)
    if name not in FROM_Z3:
        return None
    if len(args) == 1:
        return Expr(FROM_Z3[name], width, tuple(args))
    return reduce(lambda left, right: Expr(FROM_Z3[name], width, (left, right)), args)


def total(terms, width):
    """A sum in the usual order: values, subtracted values, the constant."""
    minus = constant(-1, width)
    added, subtracted, constants = [], [], []
    for term in terms:
        if term.kind == "const":
            constants.append(term)
        elif term.kind == "mul" and term.args[0] == minus:
            subtracted.append(term.args[1])
        else:
            added.append(term)
    if not added:
        added = constants or [Expr("neg", width, (subtracted.pop(0),))]
        constants = []
    result = reduce(lambda left, right: Expr("add", width, (left, right)), added)
    result = reduce(lambda left, right: Expr("sub", width, (left, right)), subtracted, result)
    return reduce(lambda left, right: Expr("add", width, (left, right)), constants, result)


def comparison(value, labels):
    """``If(condition, 1, 0)`` or its opposite."""
    condition, yes, no = value.children()
    if not (z3.is_bv_value(yes) and z3.is_bv_value(no)) or {yes.as_long(), no.as_long()} != {0, 1}:
        return None
    positive = yes.as_long() == 1
    if z3.is_not(condition):
        condition, positive = condition.arg(0), not positive
    kind = CONDITION_FROM_Z3.get(condition.decl().name())
    if kind is None or not z3.is_bv(condition.arg(0)):
        return None
    args = [from_z3(child, labels) for child in condition.children()]
    if any(arg is None for arg in args):
        return None
    return Expr(kind if positive else OPPOSITE[kind], value.size(), tuple(args))


def variables(expr):
    """Z3 names of the variables with the labels the reader knows."""
    if expr.kind == "var":
        return {f"{expr.value}|{expr.width}": expr.label}
    return {name: label for arg in expr.args for name, label in variables(arg).items()}


def never(condition):
    solver = z3.Solver()
    solver.set(timeout=TIMEOUT)
    solver.add(condition)
    return solver.check() == z3.unsat


def equivalent(one, other):
    """True only when Z3 proves both equal for every input."""
    return one.eq(other) or (one.sort() == other.sort() and never(one != other))


def simplified(expr):
    """What Z3 makes of the expression. It still has to be proven equal."""
    return from_z3(z3.simplify(to_z3(expr)), variables(expr))


def constants(expr):
    own = {expr.value} if expr.kind == "const" else set()
    return own.union(*map(constants, expr.args))


def goes_both_ways(expr, value):
    """Try a few telling inputs. They settle most conditions, and a proof costs a hundred times more."""
    names = [z3.BitVec(name, int(name.rpartition("|")[2])) for name in variables(expr)]
    guesses = {0, 1, -1}.union(*({item - 1, item, item + 1} for item in constants(expr)))
    seen = set()
    for guess in sorted(guesses):
        # All variables equal, then all different.
        for step in (0, 1):
            inputs = [(name, z3.BitVecVal(guess + step * i, name.size())) for i, name in enumerate(names)]
            seen.add(z3.simplify(z3.substitute(value, *inputs)).as_long() == 0)
            if len(seen) == 2:
                return True
    return False


def fixed_truth(expr):
    """ "nonzero" or "zero" when that holds for every input, otherwise None."""
    value = to_z3(expr)
    if goes_both_ways(expr, value):
        return None
    if never(value == 0):
        return "nonzero"
    return "zero" if never(value != 0) else None
