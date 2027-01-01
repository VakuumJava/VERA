import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { CodeToken, FunctionDetail, Inspection } from "../lib/types";
import { useWorkspace } from "../lib/store";
import { functionValues, tokenValue } from "../values/values";

type Aliases = Record<string, string>;
type NameState = {
  names: Aliases;
  // Files whose names the service already has.
  stored: Record<string, true>;
  put: (key: string, name: string) => void;
  adopt: (binaryId: string, names: Aliases) => void;
};
// Shown at once and kept by the service with the project. This copy also
// carries names made before the service stored them.
export const useNames = create<NameState>()(
  persist(
    (set) => ({
      names: {},
      stored: {},
      put: (key, name) =>
        set((state) => {
          const names = { ...state.names };
          if (name) names[key] = name;
          else delete names[key];
          return { names };
        }),
      adopt: (binaryId, fresh) =>
        set((state) => ({
          stored: { ...state.stored, [binaryId]: true },
          names: {
            ...Object.fromEntries(
              Object.entries(state.names).filter(
                ([key]) => JSON.parse(key)[0] !== binaryId,
              ),
            ),
            ...Object.fromEntries(
              Object.entries(fresh).map(([key, name]) => [
                JSON.stringify([binaryId, ...JSON.parse(key)]),
                name,
              ]),
            ),
          },
        })),
    }),
    { name: "vera-display-names-v1" },
  ),
);

export function aliasKey(
  binaryId: string,
  fn: FunctionDetail,
  token: CodeToken,
) {
  return JSON.stringify([binaryId, fn.address, token.symbol_id, token.text]);
}

export function variableRows(
  fn: FunctionDetail,
  binaryId: string,
  names: Aliases,
) {
  const groups = new Map<
    string,
    { token: CodeToken; label: string; values: Set<string>; writes: number }
  >();
  for (const t of fn.line_map) {
    if (t.kind !== "variable" || !t.symbol_id) continue;
    let group = groups.get(t.symbol_id);
    if (!group) {
      group = {
        token: t,
        label: names[aliasKey(binaryId, fn, t)] ?? t.text,
        values: new Set(),
        writes: 0,
      };
      groups.set(t.symbol_id, group);
    }
    if (t.role === "write") group.writes++;
    if (t.value_id) group.values.add(t.value_id);
  }
  return Array.from(groups.values()).filter(
    (g) => g.values.size || !g.token.text.endsWith("_local"),
  );
}

export interface ReaderLine {
  line: number;
  parts: { text: string; token?: CodeToken }[];
  text: string;
  tokens: CodeToken[];
}

const typeMap: Record<string, string> = {
  uchar: "unsigned char",
  ushort: "unsigned short",
  uint: "unsigned int",
  ulong: "unsigned long",
};
export function readerLines(
  fn: FunctionDetail,
  binaryId: string,
  names: Aliases,
  renamed?: Map<string, string>,
) {
  const byLine = new Map<number, CodeToken[]>();
  const referenced = new Set<string>();
  for (const t of fn.line_map) {
    const row = byLine.get(t.line) ?? [];
    row.push(t);
    byLine.set(t.line, row);
    if (t.symbol_id && t.role !== "declaration") referenced.add(t.symbol_id);
  }
  const result: ReaderLine[] = [];
  const raw = fn.pseudocode.replaceAll("\r\n", "\n").split("\n");
  for (let i = 0; i < raw.length; i++) {
    const line = i + 1;
    const source = raw[i].trimEnd();
    if (!source) continue;
    const tokens = byLine.get(line) ?? [];
    // Hide only standalone compiler spill declarations with no token uses.
    // This is a reading aid, never dead-code elimination or a source edit.
    const declaration = tokens.find(
      (t) => t.role === "declaration" && t.text.endsWith("_local"),
    );
    if (
      !fn.warnings.length &&
      declaration?.symbol_id &&
      !referenced.has(declaration.symbol_id) &&
      !/[=,(){}]/.test(source) &&
      source.trimEnd().endsWith(";") &&
      tokens.every((t) => t === declaration || t.kind === "type")
    )
      continue;
    const parts: ReaderLine["parts"] = [];
    let offset = 0;
    for (const t of tokens) {
      if (
        t.column < offset + 1 ||
        source.slice(t.column - 1, t.end_column - 1) !== t.text
      )
        continue;
      const plain = source.slice(offset, t.column - 1);
      if (plain) parts.push({ text: plain.replace(/,$/, ", ") });
      let text = t.text;
      if (t.kind === "variable" && t.symbol_id)
        text = names[aliasKey(binaryId, fn, t)] ?? text;
      if (t.kind === "function") text = renamed?.get(t.text) ?? text;
      if (t.kind === "type" && Object.hasOwn(typeMap, t.text))
        text = typeMap[t.text];
      parts.push({ text, token: t });
      offset = t.end_column - 1;
    }
    if (offset < source.length) parts.push({ text: source.slice(offset) });
    result.push({
      parts,
      tokens,
      line,
      text: parts.map((p) => p.text).join(""),
    });
  }
  return result;
}

export function inspectToken(fn: FunctionDetail, token: CodeToken) {
  const state = useWorkspace.getState();
  const valueId = tokenValue(token, fn) ?? declarationValue(fn, token);
  const op = fn.operations.find((o) => o.id === token.operation_id);
  if (token.kind === "function" && op?.callee && !op.callee.external) {
    state.navigate(op.callee.address, { callSite: op.address });
    return;
  }
  if (valueId || token.kind === "variable") {
    state.inspect(
      {
        token,
        valueId,
        label:
          token.kind === "keyword" && token.text === "return"
            ? "Return value"
            : undefined,
      },
      token.address,
      token.operation_id,
    );
  } else if (token.address) {
    state.set({
      address: token.address,
      selectedOp: token.operation_id,
      inspection: null,
      inspectorTab: "evidence",
    });
  }
}

export function declarationValue(fn: FunctionDetail, token: CodeToken) {
  if (token.role !== "declaration" || !token.symbol_id) return undefined;
  const { symbols, nodes } = functionValues(fn);
  // An assignment omitted from pseudocode still matters. Never select a
  // later write just because it is the only visible occurrence of a name.
  const ids = new Set(symbols.get(token.symbol_id));
  for (const item of fn.line_map)
    if (item.symbol_id === token.symbol_id && item.value_id)
      ids.add(item.value_id);
  const parameter = fn.parameters?.find((p) => p.symbol_id === token.symbol_id);
  const inputs = [...ids].filter((id) => {
    const v = nodes.get(id);
    return (
      v?.parameter_index != null &&
      fn.values[id]?.status === "argument" &&
      (!parameter ||
        (parameter.index === v.parameter_index && parameter.size === v.size))
    );
  });
  if (inputs.length === 1) return inputs[0];
  if (parameter) return undefined;
  return ids.size === 1 ? ids.values().next().value : undefined;
}

export function isRelated(token: CodeToken, inspection: Inspection | null) {
  if (token.kind === "literal" && inspection?.token?.kind === "literal") {
    // Equal literals are interned and can occur in unrelated instructions.
    return (
      token.line === inspection.token.line &&
      token.column === inspection.token.column
    );
  }
  return (
    !!inspection &&
    ((!!token.value_id && token.value_id === inspection.valueId) ||
      (!!token.symbol_id && token.symbol_id === inspection.token?.symbol_id))
  );
}
