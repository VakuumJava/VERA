import { useCallback, useEffect, useRef, useState } from "react";
import { patch, type Edit } from "../edits/patches";
import { notifyError } from "../lib/notice";
import { offsetLabel } from "./hexdata";

type Bytes = Map<number, number>;
const nothing: Bytes = new Map();

/** Joins neighbouring bytes into one edit each. */
function editsOf(bytes: Bytes): Edit[] {
  const edits: { offset: number; values: number[] }[] = [];
  for (const [offset, value] of [...bytes].sort((a, b) => a[0] - b[0])) {
    const last = edits.at(-1);
    if (last && last.offset + last.values.length === offset)
      last.values.push(value);
    else edits.push({ offset, values: [value] });
  }
  return edits.map(({ offset, values }) => ({
    offset,
    bytes: Uint8Array.from(values),
  }));
}

/** Typed bytes are on screen at once and saved together after a short pause,
 *  so one word is one step to undo. */
export function useTypedBytes() {
  const [draft, setDraft] = useState(nothing);
  const waiting = useRef<Bytes>(new Map());
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const bytes = waiting.current;
    if (!bytes.size) return;
    waiting.current = new Map();
    const first = Math.min(...bytes.keys());
    // One save at a time keeps the undo steps in the order they were typed.
    const save = saving.current.then(() =>
      patch(editsOf(bytes), `bytes at ${offsetLabel(first)}`),
    );
    saving.current = save.catch(() => undefined);
    await save.catch(notifyError);
    setDraft((old) => {
      const left = new Map(old);
      for (const [offset, value] of bytes) {
        const typedAgain = waiting.current.has(offset);
        if (left.get(offset) === value && !typedAgain) left.delete(offset);
      }
      return left;
    });
  }, []);
  useEffect(() => () => void flush(), [flush]);

  const type = (offset: number, value: number) => {
    const typed = [...waiting.current.keys()];
    const elsewhere =
      typed.length > 0 &&
      (offset < Math.min(...typed) - 1 || offset > Math.max(...typed) + 1);
    if (elsewhere) void flush();
    waiting.current.set(offset, value);
    setDraft((old) => new Map(old).set(offset, value));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 650);
  };

  /** Drops what is not saved yet. False when everything already is. */
  const discard = () => {
    if (!waiting.current.size) return false;
    clearTimeout(timer.current);
    waiting.current = new Map();
    setDraft(nothing);
    return true;
  };

  return { draft, type, flush, discard };
}
