import { Copy, Eraser, FlaskConical, PaintBucket } from "lucide-react";
import type { ExportFormat } from "./hexdata";
import type { SelectionActions } from "./useSelectionActions";

const formats: [ExportFormat, string, string][] = [
  ["hex", "Hex", "Hex bytes"],
  ["c", "C", "C array"],
  ["python", "Python", "Python bytes"],
  ["text", "Text", "ASCII text"],
];

/** The footer: a summary, then what can be done with the selected bytes. */
export function HexActions({
  summary,
  length,
  editing,
  actions,
}: {
  summary: string;
  length: number;
  editing: boolean;
  actions: SelectionActions;
}) {
  const large = length > 65536;
  return (
    <div className="hex-actions">
      <span className="muted">{summary}</span>
      {editing ? (
        <div
          className="hex-copy"
          role="group"
          aria-label="Change selected bytes"
        >
          <PaintBucket size={13} aria-hidden="true" />
          <button disabled={large} onClick={() => actions.fill(0)}>
            00
          </button>
          <button
            disabled={large}
            title="90 is NOP on x86"
            onClick={() => actions.fill(0x90)}
          >
            90
          </button>
          <button disabled={!actions.restorable} onClick={actions.restore}>
            <Eraser size={13} /> Original
          </button>
        </div>
      ) : (
        <>
          <div
            className="hex-copy"
            role="group"
            aria-label="Copy selected bytes"
          >
            <Copy size={13} aria-hidden="true" />
            {formats.map(([format, title, label]) => (
              <button
                key={format}
                disabled={actions.busy}
                onClick={() => actions.copy(format, label)}
              >
                {title}
              </button>
            ))}
          </div>
          <button
            disabled={actions.busy || large}
            title={
              large
                ? "Select up to 64 KiB"
                : "Use the selected bytes as pipeline input"
            }
            onClick={actions.toCrypto}
          >
            <FlaskConical size={13} /> Send to Crypto Lab
          </button>
        </>
      )}
    </div>
  );
}
