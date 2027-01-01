import { useMemo, useState } from "react";
import { ArrowDown, Check, X } from "lucide-react";
import { Modal } from "../ui/Common";
import type { Expected } from "../lib/solver";
import { compareOutput } from "./comparison";
import { parse } from "./formats";

export function ExpectedOutput({
  expected,
  stdout,
  change,
  close,
}: {
  close: () => void;
  expected?: Expected;
  stdout?: string;
  change: (expected?: Expected) => void;
}) {
  const [editing, edit] = useState<Expected>(
    expected ?? { mode: "text", value: "" },
  );
  const error = useMemo(() => {
    if (new TextEncoder().encode(editing.value).length > 65536)
      return "Expected output is limited to 64 KiB.";
    if (editing.mode === "hex")
      try {
        parse(editing.value, "hex");
      } catch (e) {
        return (e as Error).message;
      }
  }, [editing]);
  const preview = useMemo(
    () =>
      !error && stdout !== undefined ? compareOutput(stdout, editing) : null,
    [editing, error, stdout],
  );
  return (
    <Modal
      open
      title="Expected output"
      description="Compare stdout after each successful run of this tab. Diagnostic messages are excluded."
      onOpenChange={(on) => {
        if (!on) close();
      }}
    >
      <div className="solver-expect">
        <div>
          <select
            aria-label="Comparison format"
            value={editing.mode}
            onChange={(e) =>
              edit({ ...editing, mode: e.target.value as Expected["mode"] })
            }
          >
            <option value="text">Text</option>
            <option value="hex">Hex bytes</option>
          </select>
          <button
            disabled={stdout === undefined}
            onClick={() => {
              if (stdout !== undefined) edit({ ...editing, value: stdout });
            }}
          >
            <ArrowDown size={14} />
            Use latest output
          </button>
        </div>
        <textarea
          aria-label="Expected stdout"
          autoFocus
          spellCheck={false}
          rows={4}
          value={editing.value}
          placeholder={
            editing.mode === "hex" ? "56 45 52 41" : "Expected text…"
          }
          onChange={(e) => edit({ ...editing, value: e.target.value })}
        />
        <small>
          {editing.mode === "hex"
            ? "Compare byte pairs. Spaces, letter case and an initial 0x are ignored."
            : "Spaces matter. CRLF and LF are equivalent. One final line break is optional."}
        </small>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          preview && (
            <p role="status" data-match={preview.equal}>
              {preview.detail}
            </p>
          )
        )}
      </div>
      <div className="modal-actions">
        {expected && (
          <button
            onClick={() => {
              change();
              close();
            }}
          >
            <X size={14} />
            Remove check
          </button>
        )}
        <button
          disabled={!!error}
          className="primary"
          onClick={() => {
            change(editing);
            close();
          }}
        >
          <Check size={14} />
          Apply check
        </button>
      </div>
    </Modal>
  );
}
