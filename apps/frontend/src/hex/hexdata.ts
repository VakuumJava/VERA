import type { Address, FunctionInfo, Section } from "../lib/types";

export const ROW = 16;
export const hex = (value: number, pad = 0) =>
  value.toString(16).padStart(pad, "0");
export const offsetLabel = (value: number) => `0x${value.toString(16)}`;

export function parseBytes(text: string) {
  const bytes = new Uint8Array(text.length >> 1);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
export const printable = (byte: number) =>
  byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : "·";

export type ByteClass = "zero" | "fill" | "text" | "high" | "control";
export const byteClass = (byte: number): ByteClass =>
  byte === 0
    ? "zero"
    : byte === 0xff
      ? "fill"
      : byte >= 32 && byte <= 126
        ? "text"
        : byte > 126
          ? "high"
          : "control";

export interface Reading {
  type: string;
  value: string;
  bytes: number;
  // A pointer reading resolves to a mapped address in this file.
  target?: Address;
}

export function mappedSection(sections: Section[], address: bigint) {
  return sections.find(
    (s) =>
      s.mapped &&
      address >= BigInt(s.address) &&
      address < BigInt(s.address) + BigInt(Math.max(s.size, s.file_size)),
  );
}

// Every reading states its own width. A value that does not fit in the
// remaining bytes is omitted instead of being padded.
export function readings(
  data: Uint8Array,
  little: boolean,
  bits: number,
  sections: Section[],
): Reading[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const rows: Reading[] = [];
  if (data.length >= 1) {
    const bitText = data[0].toString(2).padStart(8, "0");
    rows.push({
      type: "binary",
      bytes: 1,
      value: `${bitText.slice(0, 4)} ${bitText.slice(4)}`,
    });
    rows.push({ type: "u8", bytes: 1, value: String(view.getUint8(0)) });
    rows.push({ type: "i8", bytes: 1, value: String(view.getInt8(0)) });
  }
  if (data.length >= 2) {
    rows.push({
      type: "u16",
      bytes: 2,
      value: String(view.getUint16(0, little)),
    });
    rows.push({
      type: "i16",
      bytes: 2,
      value: String(view.getInt16(0, little)),
    });
  }
  if (data.length >= 4) {
    rows.push({
      type: "u32",
      bytes: 4,
      value: String(view.getUint32(0, little)),
    });
    rows.push({
      type: "i32",
      bytes: 4,
      value: String(view.getInt32(0, little)),
    });
    rows.push({
      type: "f32",
      bytes: 4,
      value: decimal(view.getFloat32(0, little)),
    });
  }
  if (data.length >= 8) {
    rows.push({
      type: "u64",
      bytes: 8,
      value: String(view.getBigUint64(0, little)),
    });
    rows.push({
      type: "i64",
      bytes: 8,
      value: String(view.getBigInt64(0, little)),
    });
    rows.push({
      type: "f64",
      bytes: 8,
      value: decimal(view.getFloat64(0, little)),
    });
  }
  const width = bits === 32 ? 4 : 8;
  if (data.length >= width) {
    const pointer =
      width === 4
        ? BigInt(view.getUint32(0, little))
        : view.getBigUint64(0, little);
    const section = mappedSection(sections, pointer);
    rows.push({
      type: "pointer",
      bytes: width,
      value: section
        ? `0x${pointer.toString(16)} · ${section.name || "mapped"}`
        : `0x${pointer.toString(16)} · not mapped`,
      target: section ? `0x${pointer.toString(16)}` : undefined,
    });
  }
  return rows;
}
const decimal = (value: number) =>
  Number.isFinite(value)
    ? value !== 0 && (Math.abs(value) < 1e-4 || Math.abs(value) >= 1e15)
      ? value.toExponential(6)
      : String(Number(value.toPrecision(9)))
    : String(value);

// The NUL-terminated printable run at the cursor, if one is present.
export function textAt(data: Uint8Array, limit = 96) {
  let end = 0;
  while (end < data.length && end < limit && data[end] >= 32 && data[end] < 127)
    end++;
  if (end < 4) return null;
  return {
    value: String.fromCharCode(...data.subarray(0, end)),
    terminated: data[end] === 0,
    clipped: end === limit || end === data.length,
  };
}

// Offsets below 2^53 are exact in Number. Virtual addresses are not, so all
// address arithmetic stays in BigInt.
export function addressOf(sections: Section[], offset: number) {
  const section = sections.find((s) => {
    const start = Number(BigInt(s.offset));
    return s.file_size > 0 && offset >= start && offset < start + s.file_size;
  });
  if (!section) return { section: null, address: null };
  return {
    section,
    address: section.mapped
      ? (`0x${(BigInt(section.address) + BigInt(offset) - BigInt(section.offset)).toString(16)}` as Address)
      : null,
  };
}
export function offsetOf(sections: Section[], address: Address) {
  const value = BigInt(address);
  const section = sections.find(
    (s) =>
      s.mapped &&
      value >= BigInt(s.address) &&
      value < BigInt(s.address) + BigInt(s.file_size),
  );
  return section
    ? Number(value - BigInt(section.address) + BigInt(section.offset))
    : null;
}

export function functionAt(functions: FunctionInfo[], address: Address | null) {
  if (!address) return undefined;
  const value = BigInt(address);
  return functions.find(
    (f) =>
      !f.external &&
      value >= BigInt(f.address) &&
      value < BigInt(f.address) + BigInt(Math.max(1, f.size)),
  );
}

export type ExportFormat = "hex" | "c" | "python" | "text";
export function exportBytes(data: Uint8Array, format: ExportFormat) {
  if (format === "hex") return Array.from(data, (b) => hex(b, 2)).join(" ");
  if (format === "text") return Array.from(data, printable).join("");
  const lines: string[] = [];
  for (let i = 0; i < data.length; i += 12)
    lines.push(
      "    " +
        Array.from(data.subarray(i, i + 12), (b) => `0x${hex(b, 2)}`).join(
          ", ",
        ),
    );
  return format === "c"
    ? `const unsigned char data[${data.length}] = {\n${lines.join(",\n")}\n};`
    : `data = bytes([\n${lines.join(",\n")}\n])`;
}
