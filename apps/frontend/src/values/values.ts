import type {
  CodeToken,
  CalculationResult,
  FunctionDetail,
  Operand,
  Operation,
  ValueProgram,
  ValueSample,
} from "../lib/types";

// A checked example belongs to the exact SSA ids from one calculation. It
// must never change static facts or be applied to all definitions of a name.
export function samplePreview(
  sample: ValueSample,
  args: CalculationResult["arguments"],
) {
  const values = new Map(Object.entries(sample.inputs));
  for (const step of sample.trace) values.set(step.id, step.value);
  const inputs = args.map((arg) => arg.label + " = " + sample.inputs[arg.id]);
  return {
    summary: [...inputs, "→ " + sample.value].join("  "),
    values,
  };
}

export function indexValues<T extends ValueProgram>(fn: T) {
  const nodes = new Map<string, Operand>();
  const producers = new Map<string, T["operations"][number]>();
  const uses = new Map<string, T["operations"][number][]>();
  const symbols = new Map<string, Set<string>>();
  const add = (v: Operand) => {
    nodes.set(v.id, v);
    if (!v.symbol_id) return;
    const ids = symbols.get(v.symbol_id) ?? new Set();
    ids.add(v.id);
    symbols.set(v.symbol_id, ids);
  };
  for (const op of fn.operations) {
    if (op.output) {
      add(op.output);
      producers.set(op.output.id, op);
    }
    for (const v of op.inputs) {
      add(v);
      const all = uses.get(v.id) ?? [];
      if (all.at(-1) !== op) all.push(op);
      uses.set(v.id, all);
    }
  }
  return { nodes, producers, uses, symbols };
}

// Function responses are immutable React Query snapshots. Share one index
// across the reader, parameter shortcuts and inspector until the snapshot dies.
const indexes = new WeakMap<
  FunctionDetail,
  ReturnType<typeof indexValues<FunctionDetail>>
>();
export function functionValues(fn: FunctionDetail) {
  let index = indexes.get(fn);
  if (!index) {
    index = indexValues(fn);
    indexes.set(fn, index);
  }
  return index;
}

export function valueFormats(hex: string, width: number) {
  const n = BigInt.asUintN(width, BigInt(hex));
  const ascii = Array.from({ length: Math.ceil(width / 8) }, (_, i) =>
    Number((n >> BigInt(i * 8)) & 255n),
  );
  const printable = ascii.map((v) =>
    v >= 32 && v <= 126 ? String.fromCharCode(v) : "·",
  );
  return {
    hex: "0x" + n.toString(16).padStart(Math.ceil(width / 4), "0"),
    unsigned: n.toString(10),
    signed: BigInt.asIntN(width, n).toString(10),
    binary: n.toString(2).padStart(width, "0"),
    ascii: printable.join(""),
    bytes: ascii.map((v) => v.toString(16).padStart(2, "0")),
  };
}

export function returnValue(fn: FunctionDetail) {
  const returns = fn.operations.filter(
    (o) => o.opcode === "RETURN" && o.inputs.length === 2,
  );
  return returns.length === 1 ? returns[0].inputs[1] : null;
}

export function opValue(op?: Operation) {
  if (!op) return null;
  if (op.opcode === "RETURN" || op.opcode === "CBRANCH")
    return op.inputs[1] ?? null;
  if (op.opcode === "STORE") return op.inputs[2] ?? null;
  return op.output;
}

export function tokenAt(tokens: CodeToken[], line: number, column: number) {
  return tokens.find(
    (t) => t.line === line && t.column <= column && t.end_column > column,
  );
}

export function tokenValue(token: CodeToken, fn: FunctionDetail) {
  if (token.value_id) return token.value_id;
  if (
    token.kind !== "syntax" &&
    token.kind !== "keyword" &&
    token.kind !== "function"
  )
    return undefined;
  const op = fn.operations.find((o) => o.id === token.operation_id);
  return opValue(op)?.id;
}

export function valueLabel(v: Operand) {
  return /^\(\w+, /.test(v.text) ? v.data_type || v.space : v.text;
}
export function lineForAddress(
  fn: FunctionDetail,
  address: string | null,
  opId: string | null,
) {
  if (!address) return undefined;
  const direct =
    fn.line_map.find((t) => t.operation_id === opId && t.address === address) ??
    fn.line_map.find((t) => t.address === address);
  if (direct) return direct.line;
  const op = opId && fn.operations.find((o) => o.id === opId);
  if (op && op.output)
    return fn.line_map.find((t) => t.value_id === op.output?.id)?.line;
  return undefined;
}
