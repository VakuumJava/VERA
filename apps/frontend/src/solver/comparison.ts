import type { Expected } from "../lib/solver";
import { parse } from "./formats";

export interface CheckResult {
  equal: boolean;
  label: string;
  detail: string;
}

function lines(s: string) {
  // Keep spaces and blank lines meaningful. One final newline from print()
  // should not force an extra Return in the expectation editor.
  return s.replace(/\r\n/g, "\n").replace(/\n$/, "");
}

export function compareOutput(actual: string, expected: Expected): CheckResult {
  if (expected.mode === "hex") {
    let left: Uint8Array, right: Uint8Array;
    try {
      left = parse(expected.value, "hex");
    } catch {
      return {
        equal: false,
        label: "Invalid expectation",
        detail: "Enter complete hex byte pairs.",
      };
    }
    try {
      right = parse(actual, "hex");
    } catch {
      return {
        equal: false,
        label: "Invalid output",
        detail: "The program did not print hex byte pairs.",
      };
    }
    const display = (b: number | undefined) =>
      b === undefined
        ? "end of output"
        : "0x" + b.toString(16).padStart(2, "0");
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if (left[i] !== right[i])
        return {
          equal: false,
          label: "Byte " + (i + 1) + " differs",
          detail: `Expected ${display(left[i])}, received ${display(right[i])} at offset ${i}.`,
        };
    }
    return {
      equal: true,
      label: "Output matched",
      detail: `All ${left.length} bytes match.`,
    };
  }
  const a = Array.from(lines(expected.value)),
    b = Array.from(lines(actual));
  const display = (c: string | undefined) =>
    c === undefined ? "end of output" : JSON.stringify(c);
  let line = 1,
    column = 1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i])
      return {
        equal: false,
        label: `Diff at ${line}:${column}`,
        detail: `Expected ${display(a[i])}, received ${display(b[i])} at line ${line}, column ${column}.`,
      };
    if (a[i] === "\n") {
      line++;
      column = 1;
    } else column++;
  }
  return {
    equal: true,
    label: "Output matched",
    detail: "The text matches the expected output.",
  };
}
