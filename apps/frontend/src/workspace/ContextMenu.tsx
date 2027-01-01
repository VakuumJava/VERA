import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { canonicalAddress } from "../lib/api";
import { useNotes } from "../edits/annotations";
import { menuPoint, useMenu } from "../lib/menu";
import { useBinary, useFunction, useFunctions } from "../lib/queries";
import { type Context, codeEntries, functionEntries } from "./menuEntries";
import { MenuCard } from "./MenuCard";

// One listener serves every pane. An element names what it shows: data-peek or
// data-function for a function, data-at for a code address, and data-column for
// a token of the C listing.
export function ContextMenu() {
  const binary = useBinary().data;
  const fn = useFunction().data;
  const functions = useFunctions().data;
  const notes = useNotes();
  const context = useRef<Context>({ notes });
  context.current = { binary, fn, functions, notes };
  const menu = useMenu((s) => s.menu);
  useEffect(() => {
    const show = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (
        event.defaultPrevented ||
        (event.shiftKey && event.button === 2) ||
        !target?.closest ||
        target.closest(
          "input, textarea, select, .monaco-editor, [role=dialog], .context-menu",
        ) ||
        // Selected text keeps the menu that can copy it.
        (window.getSelection()?.toString() &&
          window.getSelection()?.containsNode(target, true))
      )
        return;
      const { fn, functions } = context.current;
      const point = menuPoint(event);
      const row = target.closest("[data-at]");
      const at = canonicalAddress(row?.getAttribute("data-at") ?? "");
      const word = target.closest("[data-column]");
      if (fn && row && (at || word)) {
        const line = Number(row.getAttribute("data-line"));
        const column = Number(word?.getAttribute("data-column"));
        const token = word
          ? fn.line_map.find((t) => t.line === line && t.column === column)
          : undefined;
        const address = token?.address ?? at ?? fn.address;
        const entries = codeEntries(
          context.current,
          address,
          token,
          row.querySelector("code, .instruction-text")?.textContent ??
            row.textContent ??
            "",
        );
        event.preventDefault();
        useMenu.getState().open({
          ...point,
          title: token?.text ?? address,
          detail: token ? address : undefined,
          entries,
        });
        return;
      }
      const owner = target.closest("[data-function], [data-peek]");
      const address = canonicalAddress(
        owner?.getAttribute("data-function") ??
          owner?.getAttribute("data-peek") ??
          "",
      );
      const info = functions?.find((f) => f.address === address);
      if (!info) return;
      event.preventDefault();
      useMenu.getState().open({
        ...point,
        title: info.name,
        detail: info.address,
        entries: functionEntries(context.current, info),
      });
    };
    document.addEventListener("contextmenu", show);
    return () => document.removeEventListener("contextmenu", show);
  }, []);
  if (!menu) return null;
  return createPortal(
    <MenuCard key={`${menu.x},${menu.y},${menu.title}`} />,
    document.body,
  );
}
