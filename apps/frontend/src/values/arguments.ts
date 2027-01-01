import type {
  Address,
  CodeToken,
  FunctionDetail,
  FunctionInfo,
  Operand,
  Operation,
  Xref,
} from "../lib/types";
import { valueLabel } from "./values";

export type Parameter = NonNullable<FunctionDetail["parameters"]>[number];

export function parameterFor(
  fn: FunctionDetail,
  node?: Operand,
  token?: CodeToken,
) {
  // A later write to the same source name has a different SSA value. Only
  // follow the original input, or the actual declaration of that input.
  if (
    node &&
    node.parameter_index != null &&
    fn.values[node.id]?.status === "argument"
  ) {
    return fn.parameters?.find(
      (p) => p.index === node.parameter_index && p.size === node.size,
    );
  }
  if (token?.role !== "declaration" || !token.symbol_id) return undefined;
  return fn.parameters?.find((p) => p.symbol_id === token.symbol_id);
}

function directReference(fn: FunctionDetail, ref: Xref) {
  return (
    ref.direction === "incoming" &&
    ref.to === fn.address &&
    ["UNCONDITIONAL_CALL", "CONDITIONAL_CALL", "CALL"].includes(ref.type)
  );
}
export function directSites(fn: FunctionDetail) {
  const seen = new Set<Address>();
  return fn.xrefs.filter((ref) => {
    if (!directReference(fn, ref) || seen.has(ref.from)) {
      return false;
    }
    seen.add(ref.from);
    return true;
  });
}

export function callerEntry(site: Xref, functions: FunctionInfo[]) {
  if (site.function_address) return site.function_address;
  // Older caches lack caller entry addresses. An index range is only a
  // lookup hint. bindArgument still requires the exact instruction AND target.
  const at = BigInt(site.from);
  const candidates = functions.filter((f) => {
    if (f.external || f.source !== "IDA Pro") return false;
    const offset = at - BigInt(f.address);
    return offset >= 0n && offset < BigInt(f.size);
  });
  return candidates.length === 1 ? candidates[0].address : site.from;
}

interface ArgumentBinding {
  reason?: string;
  widthNote?: string;
  call?: Operation;
  line?: number;
  code?: string;
  token?: CodeToken;
  operand?: Operand;
  value?: string | null;
  expression?: string;
}

export function bindArgument(
  fn: FunctionDetail,
  param: Parameter,
  site: Xref,
  caller: FunctionDetail,
): ArgumentBinding {
  if (
    !directReference(fn, site) ||
    (site.function_address && site.function_address !== caller.address)
  )
    return {
      reason:
        "The reference does not identify a direct call from this function.",
    };
  const calls = caller.operations.filter(
    (op) =>
      op.opcode === "CALL" &&
      op.address === site.from &&
      op.callee?.call_target === fn.address &&
      site.to === fn.address,
  );
  if (calls.length !== 1)
    return { reason: "No unique direct call matches this reference." };
  const call = calls[0];
  const tokens = caller.line_map.filter((t) => t.operation_id === call.id);
  const fnToken = tokens.find((t) => t.kind === "function");
  const line = fnToken?.line ?? tokens[0]?.line;
  const code = line
    ? caller.pseudocode.split(/\r?\n/)[line - 1]?.trim()
    : undefined;
  const base = { call, line, code };
  const prototype = fn.parameters ?? [];
  if (
    prototype.length !== call.inputs.length - 1 ||
    !prototype.every((p, i) => p.index === i) ||
    !prototype[param.index] ||
    prototype[param.index].size !== param.size
  ) {
    return {
      ...base,
      reason:
        "The argument count or order differs between the call and the recovered signature.",
    };
  }
  const operand = call.inputs[param.index + 1];
  const fact = caller.values[operand.id];
  const exact = tokens.filter((t) => t.value_id === operand.id);
  const token = exact.length === 1 ? exact[0] : undefined;
  const value = fact
    ? fact.status === "constant"
      ? fact.value
      : null
    : operand.constant;
  let widthNote;
  if (
    !Number.isInteger(operand.size) ||
    !Number.isInteger(param.size) ||
    operand.size < 1 ||
    operand.size > 8 ||
    param.size < 1 ||
    param.size > 8
  ) {
    return {
      ...base,
      reason: "This argument is outside the supported scalar widths.",
    };
  }
  if (operand.size !== param.size) {
    // IDA can represent two literals passed to the same int slot using
    // differently sized carriers. Accept only an actual wider literal which
    // fits exactly under both signed and unsigned interpretations. Never
    // truncate, extend, or assume anything about a register's upper bits.
    if (
      operand.size < param.size ||
      !value ||
      operand.space !== "const" ||
      operand.constant !== value ||
      !/^0x[0-9a-f]+$/i.test(value) ||
      BigInt(value) >= 1n << BigInt(param.size * 8 - 1)
    ) {
      return {
        ...base,
        reason: "The argument width cannot be matched to this parameter.",
      };
    }
    widthNote = `${operand.size * 8}-bit literal · fits the ${param.size * 8}-bit parameter`;
  }
  const expression = value ?? fact?.expression ?? valueLabel(operand);
  return {
    ...base,
    token,
    operand,
    value,
    expression,
    widthNote,
    reason: fact?.reason,
  };
}
