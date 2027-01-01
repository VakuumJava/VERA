import { useLayoutEffect } from "react";
import { dialogOpen } from "../lib/shortcuts";

/** Shortcuts of the editor. They win over the ones Monaco has itself. */
export function useSolverKeys(
  enabled: boolean,
  running: boolean,
  actions: {
    run: () => void;
    stop: () => void;
    save: () => void;
    open: () => void;
    find: () => void;
    invert: () => void;
  },
) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const chosen = (e: KeyboardEvent) => {
      if (e.key === "Escape") return running ? actions.stop : undefined;
      if ((!e.ctrlKey && !e.metaKey) || e.altKey) return;
      if (e.key === "Enter") return e.shiftKey ? actions.invert : actions.run;
      if (e.shiftKey) return e.code === "KeyO" ? actions.open : undefined;
      if (e.code === "KeyS") return actions.save;
      if (e.code === "KeyF") return actions.find;
    };
    const press = (e: KeyboardEvent) => {
      if (dialogOpen() || e.isComposing) return;
      const action = chosen(e);
      if (!action) return;
      e.preventDefault();
      if (e.key !== "Escape") e.stopPropagation();
      if (!e.repeat) action();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });
}
