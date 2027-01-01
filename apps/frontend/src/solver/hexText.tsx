import { useMemo, useState } from "react";

export function hexPreview(s: string) {
  const raw = s.trim();
  if (!raw || raw.length > 16384 || !/^(?:0x)?(?:[0-9a-f]{2}\s*)+$/i.test(raw))
    return null;
  const compact = raw.replace(/^0x/i, "").replace(/\s/g, "");
  if (!compact.length || compact.length % 2) return null;
  const bytes = Uint8Array.from(compact.match(/../g)!, (hex) =>
    parseInt(hex, 16),
  );
  const text = new TextDecoder()
    .decode(bytes)
    .replace(/[\x00-\x1f\x7f-\x9f\ufffd]/g, "·");
  return { count: bytes.length, text, hex: compact.toLowerCase() };
}

export function ByteStrip({ text }: { text: string }) {
  const preview = useMemo(() => hexPreview(text), [text]);
  const [little, toggle] = useState(false);
  if (!preview) return null;
  const { hex, count } = preview;
  return (
    <div
      className="solver-byte-strip"
      title={"Hex interpretation · " + count + " bytes"}
    >
      <span>As hex · {count} B</span>
      <code>{preview.text}</code>
      {count <= 8 && (
        <button
          className="solver-integer"
          title={
            little
              ? "Little endian · switch to big endian"
              : "Big endian · switch to little endian"
          }
          onClick={() => toggle((v) => !v)}
          aria-label={
            little ? "Switch to big endian" : "Switch to little endian"
          }
        >
          {BigInt(
            "0x" + (little ? hex.match(/../g)!.reverse().join("") : hex),
          ).toString()}
          <small>{little ? "LE" : "BE"}</small>
        </button>
      )}
    </div>
  );
}
