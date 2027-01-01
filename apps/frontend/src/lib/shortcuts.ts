// Monaco keeps a hidden Find dialog in the DOM after Esc and while its
// editor is offscreen. Only a visible dialog should own shortcuts.
export function dialogOpen() {
  for (const dialog of document.querySelectorAll<HTMLElement>(
    '[role="dialog"]:not([aria-hidden="true"])',
  )) {
    if (dialog.getClientRects().length) return true;
  }
  return false;
}

// The Latin letter on a key. With a Cyrillic, Greek or similar layout the
// typed character is not Latin, so the physical key decides instead.
export function keyOf(event: Pick<KeyboardEvent, "key" | "code">) {
  if (event.key.length !== 1) return event.key;
  const code = event.code.replace(/^Key/, "").toLowerCase();
  if (/^[\x20-\x7e]$/.test(event.key)) return event.key.toLowerCase();
  if (/^[a-z]$/.test(code)) return code;
  return (
    {
      Semicolon: ";",
      BracketLeft: "[",
      BracketRight: "]",
      Slash: "/",
      Backquote: "`",
    }[event.code] ?? event.key
  );
}

export function typing(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      !!target.closest(
        "input:not([type=checkbox]):not([type=range]), textarea, select, .monaco-editor, [role=slider]",
      ))
  );
}

// Space and Enter belong to a control that was reached with the keyboard. A
// control that merely kept focus after a click does not hold them back.
let keyboard = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (keyboard = false), true);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab" || event.key.startsWith("Arrow")) keyboard = true;
    },
    true,
  );
}
export const keyboardFocus = () =>
  keyboard &&
  !!document.activeElement?.closest("button, a, summary, [tabindex], label");

// Keys that always mean the same. The others live in keymap.ts.
export const fixedShortcuts = [
  {
    title: "Always the same",
    keys: [
      ["Esc", "Back to the previous place"],
      ["Alt ←  Alt →", "Back and forward"],
      ["Ctrl Z  Ctrl Shift Z", "Undo and redo your changes"],
      ["1 – 9", "Open a view by position"],
      ["Right click", "Actions for what is under the pointer"],
    ],
  },
  {
    title: "Search and files",
    keys: [
      ["Ctrl K", "Search everything"],
      ["Ctrl F", "Search in this function"],
      ["Ctrl Alt F", "Search all pseudocode"],
      ["Ctrl O", "Import a binary"],
      ["Ctrl `", "Analysis logs"],
      ["?", "This list"],
    ],
  },
] as const;
