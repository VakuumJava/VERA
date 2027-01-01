import type { Address } from "../lib/types";

export type Kind = "changed" | "added" | "removed" | "identical";

export interface Side {
  address: Address;
  name: string;
  size: number;
  instructions: number;
  blocks: number;
}

export interface Match {
  status: Kind;
  left: Side | null;
  right: Side | null;
  similarity: number | null;
  method: string | null;
  ambiguous: boolean;
}

export interface Comparison {
  rows: Match[];
  counts: Record<Kind, number>;
  limits: string[];
  method: string;
}

export const kinds: Kind[] = ["changed", "added", "removed", "identical"];

export const matched: Record<string, string> = {
  name: "Matched by symbol name",
  bytes: "Matched by identical normalized bytes",
  instructions: "Matched by instruction sequence",
  callers: "Matched by its position among the same callers",
  similarity: "Matched by similarity. Check that it is the same function.",
};
