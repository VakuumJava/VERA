import type { CSSProperties } from "react";
import { Bookmark, StickyNote } from "lucide-react";
import { hasListings, indexing, openFunction } from "../../lib/navigation";
import { useWorkspace } from "../../lib/store";
import type { Annotation, BinaryInfo } from "../../lib/types";
import type { Entry } from "./entries";

/** Opens an entry where it can be read: code, references or bytes. */
function open(entry: Entry, binary?: BinaryInfo) {
  const { kind, address, offset, length } = entry;
  const { set, showPane } = useWorkspace.getState();
  const select = () => set({ address, inspection: null, selectedOp: null });
  if (kind === "patch") {
    select();
    showPane("hex", { offset, length });
  } else if (kind === "string" && offset) {
    select();
    if (address && hasListings(binary))
      set({
        palette: true,
        searchPreset: { scope: "references", text: address },
      });
    else showPane("hex", { offset });
  } else if (!address) return;
  else if (kind === "section" || kind === "external") {
    select();
    showPane("hex");
  } else openFunction(binary, address, entry.label, entry.base);
}

const symbols: Partial<Record<Entry["kind"], string>> = {
  function: "ƒ",
  string: "s",
  patch: "±",
};

export function EntryRow({
  entry,
  note,
  binary,
  selected,
  style,
}: {
  entry: Entry;
  note?: Annotation;
  binary?: BinaryInfo;
  selected: boolean;
  style: CSSProperties;
}) {
  const { kind, label, address, offset, detail, error } = entry;
  const isFunction = kind === "function" || kind === "external";
  const symbol =
    kind === "note" ? (note?.comment ? ";" : "ƒ") : (symbols[kind] ?? "·");
  const title = () => {
    if (error) return `${label} · ${error}`;
    if (kind === "function" && indexing(binary))
      return `${label} · Open after indexing`;
    return label;
  };
  const trailing = () => {
    if (kind === "string")
      return address && hasListings(binary) ? "XREF" : "HEX";
    return kind === "function" || kind === "patch" ? detail : "";
  };
  return (
    <button
      className={`entity-row ${selected ? "selected" : ""}`}
      style={style}
      data-function={(kind !== "patch" && address) || undefined}
      data-mark={note?.color ?? undefined}
      disabled={!address && !offset}
      title={title()}
      onClick={() => open(entry, binary)}
    >
      <span className="entity-symbol">{symbol}</span>
      <span className="entity-label">
        <span>{label}</span>
        <small>
          {address || (offset ? `File ${offset}` : "Unmapped")}
          {kind === "note" && detail && ` · ${detail}`}
        </small>
      </span>
      {(isFunction || kind === "note") && note?.bookmark && (
        <Bookmark
          className="entity-flag"
          size={12}
          fill="currentColor"
          aria-label="Bookmarked"
        />
      )}
      {isFunction && note?.comment && (
        <StickyNote
          className="entity-flag"
          size={12}
          aria-label="Has a comment"
        />
      )}
      <small className={error ? "listing-failed" : undefined}>
        {trailing()}
      </small>
    </button>
  );
}
