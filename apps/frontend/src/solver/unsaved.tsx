import { useEffect, useRef } from "react";
import { FileCode2 } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";
import { Modal } from "../ui/Common";
import { notifyError } from "../lib/notice";
import type { Document } from "./runner";

/** Asked before the window closes while tabs have changes. */
export function QuitDialog({
  edited,
  cancel,
  review,
}: {
  edited: Document[];
  cancel: () => void;
  review: (doc: Document) => void;
}) {
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
      title="Quit VERA with unsaved edits?"
      description="These Solver tabs have changes. Review and save the source files you want to keep before quitting."
    >
      <div className="solver-unsaved">
        {edited.map((doc) => (
          <button key={doc.id} onClick={() => review(doc)}>
            <FileCode2 size={16} />
            <code>{doc.name}</code>
            <span>Review</span>
          </button>
        ))}
      </div>
      <div className="modal-actions">
        <button onClick={cancel}>Cancel</button>
        <button
          className="solver-stop"
          onClick={() => {
            void getCurrentWindow()
              .destroy()
              .catch((e: unknown) => {
                cancel();
                notifyError(e);
              });
          }}
        >
          Discard and quit
        </button>
      </div>
    </Modal>
  );
}

/** Asked before a tab with changes closes. */
export function CloseTabDialog({
  keep,
  save,
  discard,
}: {
  keep: () => void;
  save: () => void;
  discard: () => void;
}) {
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) keep();
      }}
      title="Close edited tab?"
      description="Edits are only remembered during this session. Save a copy before discarding your changes."
    >
      <div className="modal-actions">
        <button onClick={keep}>Keep editing</button>
        <button onClick={save}>Save copy</button>
        <button className="solver-stop" onClick={discard}>
          Discard
        </button>
      </div>
    </Modal>
  );
}

/** Asks before unsaved tabs are lost: `ask` in the desktop app, where VERA can
 *  show its own dialog, and the browser's question everywhere else. */
export function useCloseWarning(
  unsaved: boolean,
  ask: () => void,
  failed: (message: string) => void,
) {
  const latest = useRef(unsaved);
  latest.current = unsaved;
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested((e) => {
        if (!latest.current) return;
        e.preventDefault();
        ask();
      })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch(() =>
        failed(
          "Close warnings are unavailable. Save any edits before quitting.",
        ),
      );
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (isTauri() || !unsaved) return;
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [unsaved]);
}
