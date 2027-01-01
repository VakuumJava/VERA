import { create } from "zustand";
import { persist } from "zustand/middleware";

// Single-key commands of the workspace. The defaults follow IDA where the
// browser allows it, and each one can be moved to another key.
export const actions = {
  goto: {
    key: "g",
    label: "Go to a function or address",
    group: "Move around",
  },
  previous: { key: "[", label: "Previous function", group: "Move around" },
  next: { key: "]", label: "Next function", group: "Move around" },
  filter: { key: "/", label: "Filter the function list", group: "Move around" },
  references: {
    key: "x",
    label: "References to the selection",
    group: "Read code",
  },
  graph: { key: " ", label: "Code and control flow", group: "Read code" },
  assembly: { key: "a", label: "C and assembly", group: "Read code" },
  signature: {
    key: "s",
    label: "Byte signature of the selection",
    group: "Read code",
  },
  rename: {
    key: "n",
    label: "Rename the variable or function",
    group: "Write",
  },
  type: { key: "y", label: "Type of the variable or function", group: "Write" },
  comment: { key: ";", label: "Comment at the address", group: "Write" },
  bookmark: { key: "b", label: "Bookmark the function", group: "Write" },
  mark: { key: "m", label: "Next colour for the function", group: "Write" },
  patch: { key: "e", label: "Change the instruction", group: "Write" },
} as const;
export type Action = keyof typeof actions;
export const actionIds = Object.keys(actions) as Action[];

// Keys with a fixed meaning in the workspace.
const reserved = /^(?:[1-9?]|Escape|Tab|Enter|Arrow.*|Backspace|Delete)$/;

interface Keymap {
  custom: Partial<Record<Action, string>>;
  assign: (action: Action, key: string) => string | null;
  reset: (action?: Action) => void;
}
export const keyFor = (custom: Keymap["custom"], action: Action): string =>
  custom[action] ?? actions[action].key;

export const useKeymap = create<Keymap>()(
  persist(
    (set, get) => ({
      custom: {},
      // Returns the reason when a key cannot be used.
      assign: (action, key) => {
        const value = key.length === 1 ? key.toLowerCase() : key;
        if (reserved.test(value) || (value.length > 1 && !/^F\d+$/.test(value)))
          return `${keyName(value)} is already used by VERA`;
        const { custom } = get();
        const owner = actionIds.find(
          (id) => id !== action && keyFor(custom, id) === value,
        );
        // Two commands trade keys, so neither one is lost.
        const next = { ...custom, [action]: value };
        if (owner) next[owner] = keyFor(custom, action);
        for (const id of actionIds)
          if (next[id] === actions[id].key) delete next[id];
        set({ custom: next });
        return null;
      },
      reset: (action) => {
        if (!action) {
          set({ custom: {} });
          return;
        }
        const { custom, assign } = get();
        if (custom[action]) assign(action, actions[action].key);
      },
    }),
    { name: "vera-keymap-v1" },
  ),
);
export function actionOf(custom: Keymap["custom"], key: string) {
  return actionIds.find((action) => keyFor(custom, action) === key);
}
export const keyName = (key: string) =>
  key === " " ? "Space" : key === "Escape" ? "Esc" : key.toUpperCase();
export const useKeyLabel = (action: Action) =>
  useKeymap((s) => keyName(keyFor(s.custom, action)));
export const keyLabel = (action: Action) =>
  keyName(keyFor(useKeymap.getState().custom, action));
