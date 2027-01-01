import { memo } from "react";

/** Colours for one line. The arithmetic grammar lives in the local service. */
export const AssemblyLine = memo(function AssemblyLine({
  text,
}: {
  text: string;
}) {
  const prefix =
    text.match(
      /^\s*(?:(?:=>\s*)?(?:0x)?[\da-f]+(?:\s+<[^<>]+>)?:\s*(?:[\da-f]{2}\s+)*|[\w.$]+:\s*)?/i,
    )?.[0] ?? "";
  const code = text.slice(prefix.length);
  const comment = code.search(/;|\/\/|^#|#(?=\s|[a-z])/i);
  const instruction = comment < 0 ? code : code.slice(0, comment);
  const mnemonic = instruction.match(/^[\w.]+/)?.[0] ?? "";
  return (
    <>
      <span className="muted">{prefix}</span>
      <span className="code-keyword">{mnemonic}</span>
      {instruction
        .slice(mnemonic.length)
        .split(/((?:[$#]?[+-]?(?:0x[\da-f]+|0b[01]+|\d[\da-f]*h|\d+))\b)/gi)
        .map((t, i, all) =>
          i % 2 && !/[A-Za-z_]$/.test(all[i - 1]) ? (
            <span key={i} className="code-literal">
              {t}
            </span>
          ) : (
            t
          ),
        )}
      {comment >= 0 && <span className="muted">{code.slice(comment)}</span>}
    </>
  );
});
