import type { ValueStatus } from "../lib/types";

/** What a value turned out to be, in words. */
export const statusNames: Record<ValueStatus, string> = {
  constant: "Constant",
  argument: "Function input",
  computed: "Expression",
  unknown: "Unknown",
  call: "Call result",
  dependent: "Unresolved input",
  memory: "Memory read",
  merge: "Path dependent",
  address: "Pointer",
};
