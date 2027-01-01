import { integerQuery } from "../lib/search";
import type { Translation, ValueSample } from "../lib/types";

// One result per original line, even if an operand and its result both match.
// Keep text search available for invalid and partially typed instructions.
export function listingMatches(
  source: string,
  query: string,
  program: Translation | null,
  trace: ValueSample["trace"] | null,
) {
  const text = query.trim().toLowerCase();
  if (!text || source.length > 16384) return [];
  const rows = new Map(program?.listing.map((line) => [line.line, line]));
  const operations = new Map(
    program?.operations.map((op) => [op.output?.id, op]),
  );
  const computed = new Map(trace?.map((row) => [row.id, row.value]));
  const numeric =
    text.length <= 68 && integerQuery(text)
      ? BigInt(text.replace(/^[+-]/, "")) * (text.startsWith("-") ? -1n : 1n)
      : null;
  const results: { line: number; id: string | null }[] = [];
  function matches(value: string | null | undefined, width: number) {
    if (!value || numeric === null) return false;
    const n = BigInt(value);
    return numeric < 0n ? BigInt.asIntN(width, n) === numeric : n === numeric;
  }
  source.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const row = rows.get(line);
    let found = raw.toLowerCase().includes(text);
    if (row && program) {
      if (numeric !== null) {
        const op = operations.get(row.value_id);
        const value =
          computed.get(row.value_id) ?? program.values[row.value_id]?.value;
        found =
          matches(value, program.width) ||
          (!!row.address && BigInt(row.address) === numeric) ||
          !!op?.inputs.some((input) => matches(input.constant, input.size * 8));
      } else {
        found ||= [row.name, row.expression, row.register].some((s) =>
          s.toLowerCase().includes(text),
        );
      }
    }
    if (found) results.push({ line, id: row?.value_id ?? null });
  });
  return results;
}
