import type { Pipeline } from "../lib/types";

export function pipelineProblem(p: Pipeline): string | null {
  if (!p.operations.length) return "Add an operation to verify the pipeline.";
  const hex = p.data.replace(/[\t\n\r\f\v ]/g, "");
  if (!/^[\t\n\r\f\v ]*(?:[0-9a-f]{2}[\t\n\r\f\v ]*)*$/i.test(p.data))
    return "Input needs complete hexadecimal byte pairs, for example 00 7f ff.";
  for (const [i, step] of p.operations.entries()) {
    if (!Number.isInteger(step.value) || step.value < 0 || step.value > 255)
      return `Step ${i + 1}: use an integer from 0 to 255.`;
    if (["lookup", "permutation"].includes(step.op)) {
      const raw = (p.table_text?.[i] ?? step.table.join(", ")).trim();
      const parts = raw ? raw.split(/[,\s]+/) : [];
      if (!parts.length || parts.some((t) => !/^(?:0x[0-9a-f]+|\d+)$/i.test(t)))
        return `Step ${i + 1}: enter a complete table of integer indices.`;
      const values = parts.map(Number),
        n = step.op === "lookup" ? 256 : values.length;
      if (
        values.length !== n ||
        n > 4096 ||
        new Set(values).size !== n ||
        values.some((v) => v < 0 || v >= n)
      )
        return `Step ${i + 1}: the table must contain each value from 0 to ${n - 1} exactly once.`;
      if (step.op === "permutation" && hex.length / 2 !== n)
        return `Step ${i + 1}: this permutation requires exactly ${n} input bytes.`;
    }
  }
  return null;
}
export function parsedTable(raw: string): number[] | null {
  const parts = raw.trim() ? raw.trim().split(/[,\s]+/) : [];
  if (
    parts.length > 4096 ||
    parts.some((t) => !/^(?:0x[0-9a-f]+|\d+)$/i.test(t))
  )
    return null;
  const values = parts.map(Number);
  return values.every(Number.isSafeInteger) ? values : null;
}
