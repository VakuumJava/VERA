import { useEffect, useRef } from "react";
import { useWorkspace, type Pane } from "../lib/store";
import { useBinary, useFunction, useFunctions } from "../lib/queries";
import { openFunction } from "../lib/navigation";
import { useNames } from "../code/reader";
import { colors, useAnnotate, useNotes } from "../edits/annotations";
import { hexKeys } from "../hex/hexKeys";
import { actionOf, useKeymap } from "../lib/keymap";
import { useUndo } from "../edits/undo";
import {
  commentAddress,
  neighbourFunction,
  referenceTarget,
  renameTarget,
  typeTarget,
} from "../code/selection";
import { dialogOpen, keyboardFocus, keyOf, typing } from "../lib/shortcuts";

const views: Pane[] = [
  "overview",
  "decompiler",
  "assembly",
  "pcode",
  "cfg",
  "hex",
  "calls",
  "data",
  "space",
];
const visible = (pane: string) =>
  document
    .querySelector(`[data-tab-id="${pane}"]`)
    ?.getAttribute("aria-selected") === "true";

// Single-key commands for the static workspace. The keys follow IDA where the
// browser allows it.
export function Hotkeys() {
  const binary = useBinary().data;
  const fn = useFunction().data;
  const functions = useFunctions().data;
  const notes = useNotes();
  const annotate = useAnnotate();
  const latest = useRef({ binary, fn, functions, notes, annotate });
  latest.current = { binary, fn, functions, notes, annotate };
  useEffect(() => {
    const travel = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        typing(event.target) ||
        useWorkspace.getState().view !== "workspace" ||
        dialogOpen()
      )
        return;
      const key = keyOf(event);
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      const back = key === "z" && !event.shiftKey;
      const history = useUndo.getState();
      // A held key goes step by step and stops when it is released.
      if (event.repeat && history.busy) return;
      void history[back ? "undo" : "redo"]();
    };
    const press = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        typing(event.target)
      )
        return;
      const state = useWorkspace.getState();
      if (state.view !== "workspace" || dialogOpen()) return;
      const { binary, fn, functions, notes, annotate } = latest.current;
      const key = keyOf(event);
      const action = actionOf(useKeymap.getState().custom, key);
      const run = () => {
        const selection = { ...state, binaryId: state.binaryId ?? "" };
        if (key === "?" || (key === "/" && event.shiftKey)) {
          state.set({ prompt: { kind: "shortcuts" } });
          return true;
        }
        if (action === "goto") {
          state.set({
            palette: true,
            searchPreset: { scope: "all", text: "" },
          });
          return true;
        }
        if (key === "Escape") {
          if (state.historyIndex <= 0) return false;
          state.back();
          return true;
        }
        if ((action === "previous" || action === "next") && functions) {
          const next = neighbourFunction(
            functions,
            state.functionAddress,
            action === "next" ? 1 : -1,
          );
          if (next) openFunction(binary, next.address, next.name);
          return !!next;
        }
        if (/^[1-9]$/.test(key)) {
          state.showPane(views[Number(key) - 1]);
          return true;
        }
        if (
          (action === "patch" || action === "signature") &&
          hexKeys.run &&
          visible("hex") &&
          !["decompiler", "assembly", "cfg", "pcode"].some(visible)
        ) {
          hexKeys.run(action);
          return true;
        }
        if (!fn) return false;
        if (action === "graph") {
          if (event.repeat || (key === " " && keyboardFocus())) return false;
          if (visible("cfg")) state.showPane("decompiler");
          else state.showPane("cfg");
          return true;
        }
        if (action === "assembly") {
          state.showPane(visible("decompiler") ? "assembly" : "decompiler");
          return true;
        }
        if (action === "references") {
          state.set({
            palette: true,
            searchPreset: {
              scope: "references",
              text: referenceTarget(fn, selection),
            },
          });
          return true;
        }
        if (action === "rename") {
          state.set({
            prompt: renameTarget(
              fn,
              selection,
              useNames.getState().names,
              functions,
            ),
          });
          return true;
        }
        if (action === "comment") {
          state.set({
            prompt: {
              kind: "comment",
              address: commentAddress(fn, state.address),
            },
          });
          return true;
        }
        if (action === "bookmark" && !event.repeat) {
          const bookmark = !notes.get(fn.address)?.bookmark;
          annotate.mutate(
            { address: fn.address, change: { bookmark } },
            {
              onSuccess: () =>
                state.set({
                  notice: bookmark
                    ? `Bookmarked ${fn.name}`
                    : `Bookmark removed from ${fn.name}`,
                }),
            },
          );
          return true;
        }
        if (action === "type") {
          state.set({ prompt: typeTarget(fn, selection, functions) });
          return true;
        }
        if (action === "patch" || action === "signature") {
          state.set({
            prompt: {
              kind: action,
              address: commentAddress(fn, state.address),
              name: fn.name,
            },
          });
          return true;
        }
        if (action === "mark" && !event.repeat) {
          const now = colors.findIndex(
            (color) => color.id === notes.get(fn.address)?.color,
          );
          const color = colors[now + 1] ?? null;
          annotate.mutate(
            { address: fn.address, change: { color: color?.id ?? null } },
            {
              onSuccess: () =>
                state.set({
                  notice: color
                    ? `${color.label}: ${fn.name}`
                    : `No colour: ${fn.name}`,
                }),
            },
          );
          return true;
        }
        return false;
      };
      if (run()) event.preventDefault();
    };
    window.addEventListener("keydown", travel);
    window.addEventListener("keydown", press);
    return () => {
      window.removeEventListener("keydown", travel);
      window.removeEventListener("keydown", press);
    };
  }, []);
  return null;
}
