import { Redo2, Undo2 } from "lucide-react";
import { useWorkspace } from "../lib/store";
import { useUndo } from "./undo";

export function UndoButtons() {
  const { binaryId, past, future, busy, undo, redo } = useUndo();
  const current = useWorkspace((s) => s.binaryId);
  if (binaryId !== current || !(past.length || future.length)) return null;
  const last = past.at(-1),
    next = future.at(-1);
  return (
    <>
      <button
        className="icon-button"
        aria-label={last ? `Undo ${last.label}` : "Undo"}
        title={last ? `Undo ${last.label} · Ctrl Z` : "Nothing to undo"}
        disabled={!last || busy}
        onClick={() => void undo()}
      >
        <Undo2 size={15} />
      </button>
      <button
        className="icon-button"
        aria-label={next ? `Redo ${next.label}` : "Redo"}
        title={next ? `Redo ${next.label} · Ctrl Shift Z` : "Nothing to redo"}
        disabled={!next || busy}
        onClick={() => void redo()}
      >
        <Redo2 size={15} />
      </button>
    </>
  );
}
