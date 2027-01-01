import { canonicalAddress } from "../../lib/api";
import { byteQuery, integerQuery } from "../../lib/search";
import type { SearchScope } from "../../lib/store";

export const scopes: { key: SearchScope; title: string; hint: string }[] = [
  { key: "all", title: "All", hint: "Function, string, address, command…" },
  {
    key: "code",
    title: "This function",
    hint: "C, assembly, P-code or variable name…",
  },
  {
    key: "pseudocode",
    title: "All pseudocode",
    hint: "Find text in RAW C across all functions…",
  },
  {
    key: "strings",
    title: "Strings",
    hint: "String text, address or file offset…",
  },
  {
    key: "instruction",
    title: "Assembly",
    hint: "Instruction text or direct call name…",
  },
  {
    key: "constant",
    title: "Constant",
    hint: "Exact scalar, e.g. 83, 0x53 or -1",
  },
  { key: "bytes", title: "Bytes", hint: "Bytes, ?? for any, e.g. 48 8b ?? 24" },
  {
    key: "references",
    title: "XREF",
    hint: "References to an address, e.g. 0x102015",
  },
];
export const hintOf = (scope: SearchScope) =>
  scopes.find((s) => s.key === scope)?.hint;

/** These read the whole file, so the service runs them on Enter. */
const remote = new Set<SearchScope>([
  "instruction",
  "constant",
  "references",
  "bytes",
  "pseudocode",
]);
export const isRemote = (scope: SearchScope) => remote.has(scope);

/** What is wrong with a query, or null when it can be searched for. */
export function queryProblem(scope: SearchScope, text: string) {
  if (scope === "constant" && !integerQuery(text))
    return "Use decimal, 0x hex or 0b binary.";
  if (scope === "bytes" && !byteQuery(text))
    return "Use complete bytes, e.g. 7f 45 4c 46. ?? stands for any byte.";
  if (scope === "references" && !canonicalAddress(text))
    return "Enter a hexadecimal address.";
  return null;
}

/** What a page of results was looked for in. */
export function unitOf(scope: SearchScope) {
  if (scope === "pseudocode") return "non-empty lines";
  if (scope === "references" || scope === "bytes") return scope;
  return "instructions";
}
