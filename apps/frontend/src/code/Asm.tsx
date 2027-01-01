import { memo } from "react";
import { tokenizeAsm } from "./asm";

export const Asm = memo(function Asm({
  text,
  renamed,
}: {
  text: string;
  renamed?: Map<string, string>;
}) {
  return (
    <>
      {tokenizeAsm(text).map((token, i) =>
        token.kind === "plain" ? (
          token.text
        ) : (
          <span
            key={i}
            className={`asm-${token.kind}`}
            title={renamed?.has(token.text) ? token.text : undefined}
          >
            {renamed?.get(token.text) ?? token.text}
          </span>
        ),
      )}
    </>
  );
});
