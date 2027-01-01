import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Braces,
  CaseSensitive,
  Diff,
  Layers,
  StickyNote,
  type LucideIcon,
} from "lucide-react";
import type { PatchRun } from "../../edits/patches";
import { bytes } from "../../lib/api";
import type {
  Address,
  Annotation,
  BinaryMetadata,
  FunctionInfo,
} from "../../lib/types";

export type Category =
  | "functions"
  | "strings"
  | "imports"
  | "exports"
  | "sections"
  | "notes"
  | "patches";

export const categories: { key: Category; icon: LucideIcon; label: string }[] =
  [
    { key: "functions", icon: Braces, label: "Functions" },
    { key: "strings", icon: CaseSensitive, label: "Strings" },
    { key: "imports", icon: ArrowDownToLine, label: "Imports" },
    { key: "exports", icon: ArrowUpFromLine, label: "Exports" },
    { key: "sections", icon: Layers, label: "Sections" },
    { key: "notes", icon: StickyNote, label: "Notes" },
    { key: "patches", icon: Diff, label: "Patches" },
  ];

/** One row of the list, whatever the category. */
export interface Entry {
  kind:
    | "function"
    | "external"
    | "string"
    | "section"
    | "note"
    | "patch"
    | "symbol";
  label: string;
  address: Address | null;
  detail: string;
  error?: string | null;
  /** The image base the address was written with, when IDA moved it. */
  base?: Address;
  offset?: Address;
  length?: number;
}

export type Order = "address" | "size" | "name" | "failed";

const compareAddresses = (a: Address, b: Address) => {
  if (a === b) return 0;
  return BigInt(a) < BigInt(b) ? -1 : 1;
};
const orders: Record<Order, (a: FunctionInfo, b: FunctionInfo) => number> = {
  address: (a, b) => compareAddresses(a.address, b.address),
  size: (a, b) => b.size - a.size,
  name: (a, b) => a.name.localeCompare(b.name),
  failed: (a, b) => Number(!!b.decompile_error) - Number(!!a.decompile_error),
};
export function sortFunctions(functions: FunctionInfo[], order: Order) {
  // IDA lists by entry address already. File symbols may be unordered.
  if (order === "address" && functions[0]?.source === "IDA Pro")
    return functions;
  return [...functions].sort(orders[order]);
}

const firstBytes = (hex: string) => {
  const pairs = hex.match(/../g) ?? [];
  return pairs.slice(0, 6).join(" ") + (pairs.length > 6 ? "…" : "");
};

export function entriesOf(
  category: Category,
  {
    functions,
    meta,
    annotations,
    patches,
  }: {
    functions: FunctionInfo[];
    meta?: BinaryMetadata | null;
    annotations: Annotation[];
    patches: PatchRun[];
  },
): Entry[] {
  const base = meta?.original_imagebase;
  switch (category) {
    case "functions":
      return functions.map((f) => ({
        kind: f.external ? "external" : "function",
        label: f.name,
        address: f.address,
        detail: f.decompile_error ? "Failed" : bytes(f.size),
        error: f.decompile_error,
        base: f.source === "LIEF" ? base : undefined,
      }));
    case "strings":
      return (meta?.strings ?? []).map((s) => ({
        kind: "string",
        label: s.value,
        address: s.address,
        offset: s.offset,
        detail: s.encoding,
      }));
    case "sections":
      return (meta?.sections ?? []).map((s) => ({
        kind: "section",
        label: s.name,
        address: s.mapped ? s.address : null,
        detail: bytes(s.size),
      }));
    case "imports":
    case "exports":
      return (meta?.[category] ?? []).map((s) => ({
        kind: "symbol",
        label: s.name,
        address: s.address,
        detail: category.slice(0, -1),
        base,
      }));
    case "notes": {
      const names = new Map(functions.map((f) => [f.address, f.name]));
      return annotations.map(({ address, comment, name: given }) => {
        const name = given || names.get(address);
        return {
          kind: "note",
          label: comment || name || address,
          address,
          detail: (comment && name) || "",
        };
      });
    }
    case "patches":
      return patches.map((run) => ({
        kind: "patch",
        label: `${firstBytes(run.original)} → ${firstBytes(run.bytes)}`,
        address: run.address,
        offset: run.offset,
        length: run.length,
        detail: bytes(run.length),
      }));
  }
}
