import { Copy } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { valueFormats } from "./values";

/** One number in every common notation. */
export function NumericReadout({
  value,
  width,
}: {
  value: string;
  width: number;
}) {
  const fmt = valueFormats(value, width);
  return (
    <div className="number-readout">
      <button
        className="number-hex"
        title="Copy hexadecimal value"
        onClick={() => void copyText(fmt.hex, "Hex value")}
        type="button"
      >
        <code>{fmt.hex}</code>
        <Copy size={13} />
      </button>
      <div className="number-grid">
        <span>Unsigned</span>
        <code>{fmt.unsigned}</code>
        <span>Signed</span>
        <code>{fmt.signed}</code>
        <span title="Printable ASCII, least significant byte first">
          ASCII · LE
        </span>
        <code title={fmt.bytes.join(" ")}>{fmt.ascii}</code>
      </div>
    </div>
  );
}
