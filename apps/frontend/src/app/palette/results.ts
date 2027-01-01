import {
  ArrowUpRight,
  Braces,
  CaseSensitive,
  Code2,
  Hash,
  History,
  Search,
} from "lucide-react";
import { inspectToken, type variableRows } from "../../code/reader";
import { hasListings, indexing, openFunction } from "../../lib/navigation";
import {
  byteQuery,
  explicitAddress,
  integerQuery,
  type LocalMatch,
} from "../../lib/search";
import { useWorkspace, type SearchScope } from "../../lib/store";
import type {
  Address,
  BinaryInfo,
  FunctionDetail,
  FunctionInfo,
  ListingHit,
} from "../../lib/types";
import type { Action } from "./commands";

/** Starts another search in the palette. */
type Ask = (scope: SearchScope, text: string) => void;

export function openHex(
  address: Address | null,
  offset?: Address,
  length?: number,
) {
  const state = useWorkspace.getState();
  state.set({ address, selectedOp: null, inspection: null });
  state.showPane("hex", offset ? { offset, length } : undefined);
}

const functionRow = (
  binary: BinaryInfo | undefined,
  fn: FunctionInfo,
  kind = "Function",
): Action => ({
  label: fn.name,
  kind,
  address: fn.address,
  icon: kind === "Recent" ? History : Braces,
  run: () => {
    // Symbols read by LIEF keep the addresses of the file, before IDA rebased it.
    const base =
      fn.source === "LIEF" ? binary?.metadata?.original_imagebase : null;
    openFunction(binary, fn.address, fn.name, base);
  },
});

/** Opens an address as code, or as bytes when its section holds data. */
function addressRow(binary: BinaryInfo | undefined, address: Address) {
  const at = BigInt(address);
  const section = binary?.metadata?.sections.find(
    ({ mapped, address: start, file_size }) =>
      mapped && at >= BigInt(start) && at < BigInt(start) + BigInt(file_size),
  );
  const data = section && !section.flags.toUpperCase().includes("EXEC");
  const action: Action = {
    label: `Go to address ${address}`,
    kind: data ? "HEX" : "Code",
    icon: ArrowUpRight,
    run: () => {
      const base = section ? binary?.metadata?.imagebase : null;
      if (data) openHex(address);
      else openFunction(binary, address, address, base);
    },
  };
  // A short number is more likely a constant than an unmapped address.
  return { action, likely: !!section || address.length >= 6 };
}

/** Functions, addresses and numbers that the query itself may name. */
export function symbolResults({
  query,
  binary,
  functions = [],
  recent,
  limit,
  ask,
}: {
  query: string;
  binary?: BinaryInfo;
  functions?: FunctionInfo[];
  recent: Address[];
  limit: number;
  ask: Ask;
}) {
  const lower = query.toLowerCase();
  const address = explicitAddress(query);
  const matching = functions.filter(
    (f) => f.name.toLowerCase().includes(lower) || f.address.includes(lower),
  );
  const exact = matching.find(
    (f) => f.address === address || f.name.toLowerCase() === lower,
  );
  const guesses: Action[] = exact ? [functionRow(binary, exact)] : [];
  if (binary) {
    const place =
      address && exact?.address !== address
        ? addressRow(binary, address)
        : undefined;
    if (byteQuery(query) && /\s/.test(query))
      guesses.push({
        label: `Find bytes ${query}`,
        kind: "File",
        icon: Hash,
        keepOpen: true,
        run: () => ask("bytes", query),
      });
    if (place?.likely) guesses.push(place.action);
    if (integerQuery(query))
      guesses.push({
        label: `Find constant ${query}`,
        kind: "Binary",
        icon: Hash,
        keepOpen: true,
        run: () => ask("constant", query),
      });
    if (place && !place.likely) guesses.push(place.action);
  }
  const visited = query
    ? []
    : recent
        .map((address) => functions.find((f) => f.address === address))
        .filter((f) => !!f)
        .slice(0, 6);
  return {
    first: [
      ...guesses,
      ...visited.map((fn) => functionRow(binary, fn, "Recent")),
    ],
    functions: matching
      .filter((fn) => fn !== exact && !visited.includes(fn))
      .slice(0, limit + 1)
      .map((fn) => functionRow(binary, fn)),
  };
}

export function variableResults(
  fn: FunctionDetail,
  variables: ReturnType<typeof variableRows>,
  query: string,
): Action[] {
  const lower = query.toLowerCase();
  return variables
    .filter(
      ({ label, token }) =>
        label.toLowerCase().includes(lower) ||
        token.text.toLowerCase().includes(lower),
    )
    .map(({ label, token, writes }) => {
      const original = label === token.text ? "" : ` (${token.text})`;
      const count = writes
        ? ` · ${writes} write${writes === 1 ? "" : "s"}`
        : "";
      return {
        label: label + original + count,
        kind: "Variable",
        icon: Braces,
        run: () => {
          const state = useWorkspace.getState();
          state.set({ view: "workspace", mode: "READ" });
          state.showPane("decompiler", { line: token.line });
          inspectToken(fn, token);
        },
      };
    });
}

export const codeResults = (fn: FunctionDetail, hits: LocalMatch[]): Action[] =>
  hits.map((hit) => ({
    label: hit.label,
    kind: hit.category,
    icon: Code2,
    address: hit.address,
    run: () => {
      const state = useWorkspace.getState();
      state.set({
        address: hit.address ?? fn.address,
        selectedOp: hit.op ?? null,
        inspection: null,
        mode: hit.raw ? "RAW" : "READ",
      });
      state.showPane(hit.pane, { line: hit.line });
    },
  }));

/** A string leads to the code that uses it, or to its bytes without an index. */
export function stringResults(
  binary: BinaryInfo | undefined,
  query: string,
  limit: number,
  ask: Ask,
): Action[] {
  const lower = query.toLowerCase();
  const strings = (binary?.metadata?.strings ?? []).filter(
    (s) =>
      s.value.toLowerCase().includes(lower) ||
      s.address?.includes(lower) ||
      s.offset.includes(lower),
  );
  return strings.slice(0, limit + 1).map(({ value, address, offset }) => {
    const references = hasListings(binary) ? address : null;
    return {
      label: value,
      kind: references ? "String → XREF" : "String → HEX",
      address: address ?? offset,
      icon: CaseSensitive,
      keepOpen: !!references,
      run: () =>
        references ? ask("references", references) : openHex(null, offset),
    };
  });
}

/** Offers to look for the same text in every function. */
export function widerSearches(
  binary: BinaryInfo | undefined,
  query: string,
  ask: Ask,
): Action[] {
  const searches: Action[] = [];
  if (binary?.preparation?.lines)
    searches.push({
      label: `Find in all pseudocode · ${query}`,
      kind: "Binary",
      icon: Code2,
      keepOpen: true,
      run: () => ask("pseudocode", query),
    });
  if (binary && !indexing(binary))
    searches.push({
      label: `Find in assembly · ${query}`,
      kind: "Binary",
      icon: Search,
      keepOpen: true,
      run: () => ask("instruction", query),
    });
  return searches;
}

/** One hit from the service: a line of C, an instruction or a file offset. */
export function listingRow(hit: ListingHit): Action {
  const { function_address: fn, function_name: name, line } = hit;
  return {
    label: [hit.text, hit.symbol].filter(Boolean).join(" · "),
    kind: line
      ? `L${line} · ${name || "RAW"}`
      : name || (hit.offset ? "File offset" : "HEX"),
    address: hit.address ?? hit.offset ?? fn,
    icon: Code2,
    run: () => {
      const state = useWorkspace.getState();
      if (!fn) openHex(hit.address, hit.offset, hit.length);
      else if (line && hit.column && hit.end_column) {
        state.navigate(fn, { mode: "RAW", line });
        state.showPane("decompiler", {
          line,
          rawSelection: {
            startLineNumber: line,
            startColumn: hit.column,
            endLineNumber: line,
            endColumn: hit.end_column,
          },
        });
      } else {
        state.navigate(fn);
        state.set({ address: hit.address });
        state.showPane("assembly");
      }
    },
  };
}
