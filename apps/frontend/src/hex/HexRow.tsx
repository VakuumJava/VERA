import { memo } from "react";
import { byteClass, hex, printable, ROW } from "./hexdata";

/** One line of sixteen bytes: the offset, the hex column and the text column. */
export const HexRow = memo(function HexRow({
  start,
  width,
  chunk,
  edited,
  low,
  high,
  cursor,
}: {
  start: number;
  width: number;
  chunk?: Uint8Array;
  // One bit per changed byte.
  edited: number;
  low: number;
  high: number;
  cursor: number;
}) {
  const cells = Array.from({ length: ROW }, (_, i) => i);
  return (
    <tr>
      <td className="muted">{hex(start, 8)}</td>
      {cells.map((i) => {
        const offset = start + i;
        if (i >= width) return <td key={i} />;
        const byte = chunk?.[i];
        const inside = low >= 0 && offset >= low && offset <= high;
        return (
          <td
            key={i}
            data-offset={offset}
            className={[
              byte === undefined ? "hex-wait" : `byte-${byteClass(byte)}`,
              edited & (1 << i) && "hex-edited",
              inside && "hex-match",
              offset === cursor && "hex-cursor",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {byte === undefined ? "··" : hex(byte, 2)}
          </td>
        );
      })}
      <td className="ascii">
        {cells.slice(0, width).map((i) => {
          const byte = chunk?.[i],
            offset = start + i;
          return (
            <span
              key={i}
              data-offset={offset}
              className={
                (low >= 0 && offset >= low && offset <= high
                  ? "ascii-match "
                  : "") +
                (edited & (1 << i) ? "hex-edited " : "") +
                (byte === undefined ? "" : `byte-${byteClass(byte)}`)
              }
            >
              {byte === undefined ? " " : printable(byte)}
            </span>
          );
        })}
      </td>
    </tr>
  );
});
