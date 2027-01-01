import { create } from "zustand";
import { useWorkspace } from "../lib/store";
import { notify, notifyError } from "../lib/notice";

// One change the reader made, with both directions. A step belongs to one
// binary, so opening another file starts a new history.
export interface Step {
  label: string;
  undo: () => Promise<unknown> | unknown;
  redo: () => Promise<unknown> | unknown;
}
interface UndoState {
  binaryId: string | null;
  past: Step[];
  future: Step[];
  busy: boolean;
  push: (step: Step) => void;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}
const LIMIT = 200;

export const useUndo = create<UndoState>()((set, get) => {
  const run = async (back: boolean, file: string | null) => {
    // The reader opened another file while this step waited for its turn.
    if (useWorkspace.getState().binaryId !== file) return;
    const { past, future, binaryId } = get();
    const step = binaryId === file ? (back ? past : future).at(-1) : undefined;
    if (!step) {
      notify(back ? "Nothing to undo" : "Nothing to redo");
      return;
    }
    set({ busy: true });
    try {
      await (back ? step.undo() : step.redo());
      // The first change in another file has already replaced this history.
      if (get().binaryId === file)
        set((s) => ({
          past: back ? s.past.filter((x) => x !== step) : [...s.past, step],
          future: back
            ? [...s.future, step]
            : s.future.filter((x) => x !== step),
        }));
      notify(`${back ? "Undone" : "Redone"}: ${step.label}`);
    } catch (error) {
      notifyError(error);
    } finally {
      set({ busy: false });
    }
  };
  // Steps run one after another, so a quick undo and redo are both carried out.
  let queue = Promise.resolve();
  const travel = (back: boolean) => {
    const file = useWorkspace.getState().binaryId;
    queue = queue.then(() => run(back, file));
    return queue;
  };
  return {
    binaryId: null,
    past: [],
    future: [],
    busy: false,
    push: (step) => {
      const binaryId = useWorkspace.getState().binaryId;
      set((s) => ({
        binaryId,
        past: [...(s.binaryId === binaryId ? s.past : []), step].slice(-LIMIT),
        future: [],
      }));
    },
    undo: () => travel(true),
    redo: () => travel(false),
  };
});
