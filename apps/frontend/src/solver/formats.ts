export const labels = {
  hex: "Hex",
  array: "Byte array",
  utf8: "UTF-8 text",
  base64: "Base64",
  base64url: "Base64URL",
  bits: "Binary bits",
  percent: "%HH bytes",
  escaped: "\\xNN",
};
export type Format = keyof typeof labels;

export function detect(input: string): Format {
  const t = input.trim();
  if (t.startsWith("[") || /^(?:\d+|0x[\da-f]+)\s*,/i.test(t)) return "array";
  if (t.startsWith("\\x")) return "escaped";
  if (/^(?:%[\da-f]{2})+$/i.test(t)) return "percent";
  if (/^0b[01]{8}/i.test(t)) return "bits";
  if (/^(?:0x)?(?:[\da-f]{2}\s*)+$/i.test(t)) return "hex";
  return "utf8";
}

export function parse(input: string, format: Format): Uint8Array {
  if (format === "utf8") return new TextEncoder().encode(input);
  const t = input.trim();
  if (!t) return new Uint8Array();
  if (format === "array") {
    if (t.startsWith("[") !== t.endsWith("]"))
      throw Error("Close both square brackets or omit both.");
    const body = (t.startsWith("[") ? t.slice(1, -1) : t).trim();
    if (!body) return new Uint8Array();
    return Uint8Array.from(body.replace(/,$/, "").split(","), (token, i) => {
      const value = token.trim();
      if (!/^(?:0x[\da-f]{1,2}|\d{1,3})$/i.test(value) || Number(value) > 255)
        throw Error("Item " + (i + 1) + " must be a byte from 0 to 255.");
      return Number(value);
    });
  }
  if (format === "bits") {
    if (!/^(?:(?:0b)?[01]{8}\s*)+$/i.test(t))
      throw Error("Use complete groups of eight bits, e.g. 01010110 01000101.");
    return Uint8Array.from(t.replace(/0b/gi, "").match(/[01]{8}/g) ?? [], (s) =>
      parseInt(s, 2),
    );
  }
  if (format === "percent") {
    if (!/^(?:%[\da-f]{2}\s*)+$/i.test(t))
      throw Error("Use %HH for every byte, e.g. %56%45.");
    return Uint8Array.from(t.match(/[\da-f]{2}/gi) ?? [], (s) =>
      parseInt(s, 16),
    );
  }
  if (format === "base64" || format === "base64url") {
    let text = t.replace(/\s/g, "");
    if (format === "base64url") {
      if (!/^[\w-]+={0,2}$/.test(text) || text.length % 4 === 1)
        throw Error(
          "Expected Base64URL with '-' and '_' and optional padding.",
        );
      text = text.replace(/-/g, "+").replace(/_/g, "/");
      if (!text.includes("=")) text += "=".repeat((4 - (text.length % 4)) % 4);
    }
    let data;
    try {
      data = atob(text);
    } catch {
      throw Error("Expected a standard Base64 string.");
    }
    if (btoa(data) !== text)
      throw Error("Check the final Base64 bytes and padding.");
    return Uint8Array.from(data, (c) => c.charCodeAt(0));
  }
  if (format === "escaped" && !/^(?:\\x[\da-f]{2})+$/i.test(t))
    throw Error("Expected a sequence such as \\x56\\x45.");
  const text =
    format === "escaped" ? t.replace(/\\x/gi, "") : t.replace(/^0x/i, "");
  if (!/^(?:[\da-f]{2}\s*)+$/i.test(text))
    throw Error("Enter hex byte pairs, optionally separated by spaces.");
  return Uint8Array.from(text.match(/[\da-f]{2}/gi) ?? [], (s) =>
    parseInt(s, 16),
  );
}

export function formatBytes(data: Uint8Array, format: Format): string {
  if (format === "utf8") {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        data,
      );
    } catch {
      throw Error(
        "These bytes are not valid UTF-8. Choose a binary representation.",
      );
    }
  }
  if (format === "array") return "[" + data.join(", ") + "]";
  if (format === "bits")
    return Array.from(data, (b) => b.toString(2).padStart(8, "0")).join(" ");
  if (format === "percent")
    return Array.from(
      data,
      (b) => "%" + b.toString(16).toUpperCase().padStart(2, "0"),
    ).join("");
  if (format === "base64" || format === "base64url") {
    let binary = "";
    for (let i = 0; i < data.length; i += 4096)
      binary += String.fromCharCode(...data.subarray(i, i + 4096));
    const encoded = btoa(binary);
    return format === "base64"
      ? encoded
      : encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  return Array.from(
    data,
    (b) =>
      (format === "escaped" ? "\\x" : "") + b.toString(16).padStart(2, "0"),
  ).join("");
}
