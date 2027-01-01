import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { notify } from "./notice";

let question: (() => void) | null = null;

/** Asks before the window closes, until the returned function is called. */
export function askBeforeClosing(ask: () => void) {
  question = ask;
  return () => {
    if (question === ask) question = null;
  };
}

export function handleClose(event: { preventDefault: () => void }) {
  if (!question) return;
  event.preventDefault();
  question();
}

/** Answers the close button of the desktop window.
 *
 *  Once a page has listened for it, Tauri waits for an answer even after that
 *  page is reloaded. So every page listens from its start, not only Solver.
 *  Otherwise the window could not be closed after a reload. */
export function listenForClose() {
  if (!isTauri()) return;
  getCurrentWindow()
    .onCloseRequested(handleClose)
    .catch(() =>
      notify("Close warnings are unavailable. Save any edits before quitting."),
    );
}
