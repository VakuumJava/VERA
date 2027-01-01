import { useEffect, useState } from "react";
import { ArrowUpRight, PencilLine, Search } from "lucide-react";
import { openFunction } from "../lib/navigation";
import { notify } from "../lib/notice";
import { keyLabel } from "../lib/keymap";
import { useWorkspace } from "../lib/store";
import type { BinaryInfo, FunctionInfo } from "../lib/types";
import { offsetLabel, type addressOf } from "./hexdata";

/** The offset field, where the cursor is, and which bytes are shown. */
export function HexToolbar({
  binary,
  offset,
  place,
  owner,
  patched,
  original,
  editing,
  go,
  showOriginal,
  edit,
}: {
  binary: BinaryInfo;
  offset: number;
  place: ReturnType<typeof addressOf>;
  owner?: FunctionInfo;
  patched: boolean;
  original: boolean;
  editing: boolean;
  go: (offset: number) => void;
  showOriginal: (on: boolean) => void;
  edit: (on: boolean) => void;
}) {
  const [typed, setTyped] = useState(offsetLabel(offset));
  useEffect(() => setTyped(offsetLabel(offset)), [offset]);

  const submit = () => {
    const value = typed.trim();
    const target = /^(?:0x[0-9a-f]+|\d+)$/i.test(value) ? Number(value) : NaN;
    if (Number.isSafeInteger(target) && target < binary.size) go(target);
    else
      notify(
        `Enter a file offset below ${offsetLabel(binary.size)}, for example 0x100.`,
      );
  };

  return (
    <form
      className="hex-toolbar"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label>
        Offset{" "}
        <input
          aria-label="HEX file offset"
          className="mono"
          value={typed}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
      <button type="submit">Go</button>
      <div className="hex-place" aria-live="polite">
        {place.section && <span>{place.section.name || "(unnamed)"}</span>}
        {place.address && <code>{place.address}</code>}
        {owner && (
          <button
            type="button"
            className="text-link"
            data-peek={owner.address}
            onClick={() => {
              openFunction(binary, owner.address, owner.name);
              useWorkspace
                .getState()
                .set({ address: place.address, selectedOp: null });
            }}
          >
            {owner.name} <ArrowUpRight size={12} />
          </button>
        )}
      </div>
      {patched && (
        <div className="segmented" role="group" aria-label="Shown bytes">
          <button
            type="button"
            aria-pressed={!original}
            onClick={() => showOriginal(false)}
          >
            Patched
          </button>
          <button
            type="button"
            aria-pressed={original}
            onClick={() => showOriginal(true)}
          >
            Original
          </button>
        </div>
      )}
      <button
        type="button"
        className="hex-edit"
        aria-pressed={editing}
        title={`Edit bytes · ${keyLabel("patch")}`}
        onClick={() => edit(!editing)}
      >
        <PencilLine size={14} /> Edit
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Find bytes"
        title="Find bytes in file"
        onClick={() =>
          useWorkspace.getState().set({
            palette: true,
            searchPreset: { scope: "bytes", text: "" },
          })
        }
      >
        <Search size={14} />
      </button>
    </form>
  );
}
