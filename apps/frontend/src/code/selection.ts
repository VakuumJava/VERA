import type { Prompt } from "../lib/store";
import type {
  Address,
  CodeToken,
  FunctionDetail,
  FunctionInfo,
  Inspection,
} from "../lib/types";
import { aliasKey } from "./reader";

interface Selection {
  binaryId: string;
  address: Address | null;
  selectedOp: string | null;
  inspection: Inspection | null;
}

// The function named by the selected token or call, when there is one.
function selectedCallee(fn: FunctionDetail, selection: Selection) {
  if (!selection.selectedOp) return undefined;
  const callee = fn.operations.find(
    (o) => o.id === selection.selectedOp,
  )?.callee;
  return callee ?? undefined;
}

// What X looks up: a called function, then the data an instruction uses, then
// the function on screen.
export function referenceTarget(
  fn: FunctionDetail,
  selection: Selection,
): Address {
  const callee = selectedCallee(fn, selection);
  if (callee) return callee.address;
  if (selection.address && selection.address !== fn.address) {
    const data = fn.xrefs.find(
      (x) =>
        x.direction === "outgoing" &&
        x.from === selection.address &&
        /DATA|READ|WRITE|OFFSET/.test(x.type),
    );
    if (data) return data.to;
  }
  return fn.address;
}

// What N renames: the selected variable, otherwise the called function under
// the selection, otherwise the function on screen.
export function renameTarget(
  fn: FunctionDetail,
  selection: Selection,
  names: Record<string, string>,
  functions: FunctionInfo[] = [],
): Prompt {
  const token = selection.inspection?.token;
  if (token?.kind === "variable" && token.symbol_id) {
    const key = aliasKey(selection.binaryId, fn, token);
    return {
      kind: "variable",
      key,
      name: names[key] ?? token.text,
      original: token.text,
      taken: fn.line_map
        .filter((t) => t.kind === "variable" && t.symbol_id !== token.symbol_id)
        .map((t) => names[aliasKey(selection.binaryId, fn, t)] ?? t.text),
    };
  }
  const callee = selectedCallee(fn, selection);
  const address = callee && !callee.external ? callee.address : fn.address;
  const listed = functions.find((f) => f.address === address);
  return {
    kind: "rename",
    address,
    name: listed?.name ?? (address === fn.address ? fn.name : callee!.name),
  };
}

// What Y types: a local variable by name, a called function, otherwise the
// function on screen. A parameter belongs to the type of its function.
export function typeTarget(
  fn: FunctionDetail,
  selection: Selection,
  functions: FunctionInfo[] = [],
): Prompt {
  const token = selection.inspection?.token;
  if (
    token?.kind === "variable" &&
    token.symbol_id &&
    !fn.parameters?.some((p) => p.symbol_id === token.symbol_id)
  )
    return {
      kind: "type",
      address: fn.address,
      name: fn.name,
      variable: token.text,
    };
  const callee = selectedCallee(fn, selection);
  const address = callee?.address ?? fn.address;
  return {
    kind: "type",
    address,
    name:
      functions.find((f) => f.address === address)?.name ??
      callee?.name ??
      fn.name,
  };
}

export function commentAddress(fn: FunctionDetail, address: Address | null) {
  return address && fn.instructions.some((i) => i.address === address)
    ? address
    : fn.address;
}

// Workspace names by the symbol IDA printed. Only symbols a person renamed
// are listed, so untouched code renders exactly as Hex-Rays produced it.
export function renamedSymbols(functions: FunctionInfo[] = []) {
  const names = new Map<string, string>();
  for (const fn of functions)
    if (fn.original_name && fn.original_name !== fn.name)
      names.set(fn.original_name, fn.name);
  return names;
}

export function neighbourFunction(
  functions: FunctionInfo[],
  address: Address | null,
  step: 1 | -1,
) {
  const rows = functions
    .filter((f) => !f.external)
    .sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
  if (!rows.length) return undefined;
  const at = rows.findIndex((f) => f.address === address);
  if (at < 0) return step > 0 ? rows[0] : rows[rows.length - 1];
  return rows[(at + step + rows.length) % rows.length];
}

export function tokenFunction(
  fn: FunctionDetail,
  token: CodeToken,
): FunctionInfo | undefined {
  if (token.kind !== "function" || !token.operation_id) return undefined;
  return (
    fn.operations.find((o) => o.id === token.operation_id)?.callee ?? undefined
  );
}
