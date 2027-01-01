import { useEffect, useRef } from "react";
import { keyOf } from "../lib/shortcuts";
import { useWorkspace } from "../lib/store";

interface Actions {
  logsOpen: boolean;
  showLogs: (open: boolean) => void;
  openPicker: () => void;
  /** Pseudocode search needs the prepared listings of the open file. */
  prepared: boolean;
}

/** Opens the palette on the text the user is most likely looking at. */
function openSearch(event: KeyboardEvent, prepared: boolean) {
  const { view, functionAddress, mode, set } = useWorkspace.getState();
  const inWorkspace = view === "workspace";
  const wholeBinary = inWorkspace && prepared;
  const searchesHere =
    event.shiftKey ||
    (event.altKey && wholeBinary) ||
    (inWorkspace && functionAddress && mode !== "RAW");
  // Elsewhere Ctrl F belongs to the editor under the cursor.
  if (!searchesHere) return false;
  const scope =
    wholeBinary && (event.altKey || !functionAddress)
      ? "pseudocode"
      : functionAddress
        ? "code"
        : "all";
  set({ palette: true, searchPreset: { scope, text: "" } });
  return true;
}

export function useGlobalShortcuts(actions: Actions) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { logsOpen, showLogs, openPicker, prepared } = latest.current;
      const state = useWorkspace.getState();
      const calculating =
        state.inspection?.calculator && state.view === "workspace";
      if (calculating) return;
      if (event.key === "Escape" && logsOpen) return showLogs(false);

      const run = (action: () => void) => {
        event.preventDefault();
        action();
      };
      if (event.altKey && event.key === "ArrowLeft") return run(state.back);
      if (event.altKey && event.key === "ArrowRight") return run(state.forward);
      if (!event.ctrlKey && !event.metaKey) return;
      switch (keyOf(event)) {
        case "`":
          return run(() => showLogs(!logsOpen));
        case "k":
          return run(() => state.set({ palette: !state.palette }));
        case "o":
          return run(openPicker);
        case "f":
          if (openSearch(event, prepared)) event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
