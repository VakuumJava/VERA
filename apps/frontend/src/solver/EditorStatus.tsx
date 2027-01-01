import type { RefObject } from "react";
import { Copy, Repeat2, Search, WrapText } from "lucide-react";
import { copyText } from "../lib/clipboard";
import type { Cursor, EditorHandle } from "./SourceBox";

/** The line under the editor: what is selected, the cursor and the view. */
export function EditorStatus({
  cursor,
  editor,
  source,
  wrap,
  setWrap,
  invert,
}: {
  cursor: Cursor;
  editor: RefObject<EditorHandle | null>;
  source: string;
  wrap: boolean;
  setWrap: (on: boolean) => void;
  invert: () => void;
}) {
  return (
    <div className="solver-editor-status">
      {cursor.selected ? (
        <button
          className="solver-transfer"
          title="Invert selected operations (Ctrl+Shift+Enter)"
          onClick={invert}
        >
          <Repeat2 size={14} />
          REIT selection
        </button>
      ) : (
        <span className="solver-hint">
          Select operations to invert with <b>REIT</b>
        </span>
      )}
      <span className="spacer" />
      <code>
        Ln {cursor.line}, Col {cursor.column}
      </code>
      <button
        className="icon-button"
        title="Find (Ctrl+F)"
        aria-label="Find in solver"
        onClick={() => editor.current?.find()}
      >
        <Search size={14} />
      </button>
      <button
        className="icon-button"
        title="Wrap lines"
        aria-label="Wrap lines"
        aria-pressed={wrap}
        onClick={() => setWrap(!wrap)}
      >
        <WrapText size={15} />
      </button>
      <button
        className="icon-button"
        title="Copy program"
        aria-label="Copy program"
        onClick={() => void copyText(source, "Program")}
      >
        <Copy size={14} />
      </button>
    </div>
  );
}
