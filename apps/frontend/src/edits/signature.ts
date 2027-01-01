import type { Address } from "../lib/types";

// A byte pattern from the service. "x" in the mask is a byte that must match,
// "?" one that the linker or loader decides.
export interface Signature {
  address: Address;
  offset: Address;
  section: string;
  length: number;
  bytes: string;
  mask: string;
  items: {
    address: Address;
    bytes: string;
    mask: string;
    text: string | null;
  }[];
  matches: number;
  capped: boolean;
  offsets: Address[];
  searched: number;
  code: boolean;
  edited: boolean;
}
export type SignatureFormat = "ida" | "yara" | "mask";

const pairs = (text: string) => text.match(/../g) ?? [];

export function formatSignature(
  signature: Pick<Signature, "bytes" | "mask" | "address">,
  format: SignatureFormat,
  name = "pattern",
) {
  const bytes = pairs(signature.bytes);
  const wild = [...signature.mask].map((m) => m !== "x");
  if (format === "ida")
    return bytes.map((b, i) => (wild[i] ? "??" : b.toUpperCase())).join(" ");
  if (format === "mask")
    return `"${bytes.map((b, i) => `\\x${wild[i] ? "00" : b}`).join("")}"\n"${signature.mask}"`;
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16)
    lines.push(
      "      " +
        bytes
          .slice(i, i + 16)
          .map((b, j) => (wild[i + j] ? "??" : b.toUpperCase()))
          .join(" "),
    );
  const rule = name.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^(?=\d)/, "_");
  return `rule ${rule || "pattern"}\n{\n  strings:\n    $code = {\n${lines.join("\n")}\n    }\n  condition:\n    $code\n}`;
}
