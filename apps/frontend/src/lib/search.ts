import type { ReaderLine } from "../code/reader";
import { canonicalAddress } from "./api";
import type { Address, FunctionDetail } from "./types";

export type LocalMatch = {
  label: string;
  category: string;
  address: Address | null;
  pane: "decompiler" | "pcode" | "assembly";
  line?: number;
  op?: string;
  raw?: boolean;
};

export function integerQuery(text: string) {
  return /^[+-]?(?:\d+|0x[0-9a-f]+|0b[01]+)$/i.test(text.trim());
}
export function byteQuery(text: string) {
  const value = text.trim();
  // ?? stands for any byte and 4? for any low digit. One digit must be known.
  return (
    /^(?:0x)?(?:[a-f\d]{2}\s*)+$/i.test(value) ||
    (/^(?:(?:[a-f\d?]{2}|\?)(?:\s+|$))+$/i.test(value) &&
      /[a-f\d]/i.test(value))
  );
}
export function explicitAddress(text: string) {
  const v = text.trim();
  return /^(?:0x[\da-f]+|[\da-f]{4,})$/i.test(v) ? canonicalAddress(v) : null;
}

export function localSearch(
  fn: FunctionDetail,
  reader: ReaderLine[],
  text: string,
  max = 100,
): LocalMatch[] {
  const q = text.toLowerCase().trim();
  const results: LocalMatch[] = [];
  if (!q) return results;
  const raw = fn.pseudocode.replaceAll("\r\n", "\n").split("\n");
  const byLine = new Map(reader.map((row) => [row.line, row]));
  for (let i = 0; i < raw.length; i++) {
    const row = byLine.get(i + 1);
    const readable = row?.text.toLowerCase().includes(q);
    if (!readable && !raw[i].toLowerCase().includes(q)) continue;
    const match =
      row?.tokens.find((t) => t.text.toLowerCase().includes(q) && t.address) ??
      row?.tokens.find((t) => t.address);
    results.push({
      label: (readable ? row!.text : raw[i]).trim(),
      category: `${readable ? "C" : "RAW"} · L${i + 1}`,
      line: i + 1,
      pane: "decompiler",
      address: match?.address ?? null,
      op: match?.operation_id ?? undefined,
      raw: !readable,
    });
    if (results.length >= max) return results;
  }
  for (const instruction of fn.instructions) {
    if (`${instruction.address} ${instruction.text}`.toLowerCase().includes(q))
      results.push({
        label: instruction.text,
        category: "ASM",
        address: instruction.address,
        pane: "assembly",
      });
    if (results.length >= max) return results;
  }
  for (const op of fn.operations) {
    const label = [
      op.opcode,
      op.callee?.name,
      ...op.inputs.map((v) => v.text),
      op.output?.text,
    ]
      .filter(Boolean)
      .join(" ");
    if (label.toLowerCase().includes(q))
      results.push({
        label,
        category: "P-code",
        address: op.address,
        pane: "pcode",
        op: op.id,
      });
    if (results.length >= max) return results;
  }
  return results;
}
