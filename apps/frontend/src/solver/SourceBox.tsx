import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { selectionOf, type Inverse, type Selection } from "../lib/solver";

const CodeEditor = lazy(() => import("./CodeEditor"));

export interface EditorHandle {
  read: (docId: number) => string | undefined;
  selection: () => Selection | null;
  reveal: (
    line: number,
    column?: number,
    endLine?: number,
    endColumn?: number,
    focus?: boolean,
  ) => void;
  find: () => void;
}
export interface Cursor {
  line: number;
  column: number;
  selected: boolean;
  start: number;
  end: number;
}
export interface CodeProps {
  docId: number;
  keep?: number[];
  language: string;
  value: string;
  label: string;
  startLine?: number;
  initialRange?: Inverse["trace"][number];
  wrap?: boolean;
  onChange: (text: string) => void;
  onCursor?: (cursor: Cursor) => void;
  onInspect?: (line: number, column: number) => void;
  handle: RefObject<EditorHandle | null>;
}

// Run in the editor after its handle exists, including a lazy Monaco mount.
export function useInitialRange(
  handle: CodeProps["handle"],
  range: CodeProps["initialRange"],
) {
  useEffect(() => {
    if (range)
      handle.current?.reveal(
        range.line,
        range.column,
        range.end_line,
        range.end_column,
        false,
      );
  }, [range, handle]);
}

export function SourceBox(props: CodeProps) {
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 650px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 650px)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return (
    <div className="solver-source-box">
      {compact ? (
        <PlainEditor {...props} />
      ) : (
        <Suspense
          fallback={<div className="loading">Loading local editor…</div>}
        >
          <CodeEditor {...props} />
        </Suspense>
      )}
    </div>
  );
}

function PlainEditor({
  value,
  docId,
  label,
  onChange,
  onCursor,
  onInspect,
  handle,
  initialRange,
  startLine = 1,
  wrap,
}: CodeProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [find, setFind] = useState<string | null>(null);
  const [miss, setMiss] = useState(false);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    handle.current = {
      read: (id) => (id === docId ? el.value : undefined),
      selection() {
        const part = selectionOf(el);
        return part
          ? { ...part, startLine: part.startLine + startLine - 1 }
          : null;
      },
      reveal(line, column = 1, endLine, endColumn, focus = true) {
        const index = Math.max(0, line - startLine);
        const lines = el.value.split("\n");
        const position = (row: number, col: number) =>
          lines.slice(0, row).reduce((n, t) => n + t.length + 1, 0) + col - 1;
        const offset = position(index, column);
        const end =
          endLine && endColumn
            ? position(endLine - startLine, endColumn)
            : offset;
        if (focus) el.focus();
        el.setSelectionRange(offset, end);
        if (end > offset) {
          const style = getComputedStyle(el);
          const ctx = document.createElement("canvas").getContext("2d");
          if (ctx) {
            ctx.font = style.fontSize + " " + style.fontFamily;
            const left = ctx.measureText(
              lines[index]?.slice(0, column - 1) ?? "",
            ).width;
            el.scrollLeft = Math.max(0, left - 28);
          }
        }
        el.scrollTop = Math.max(
          0,
          index * parseFloat(getComputedStyle(el).lineHeight) -
            el.clientHeight / 2,
        );
      },
      find() {
        setFind("");
        setMiss(false);
      },
    };
    return () => {
      handle.current = null;
    };
  }, [handle, startLine, docId]);
  useInitialRange(handle, initialRange);
  const next = () => {
    const el = input.current;
    if (!el || !find) return;
    let n = el.value.indexOf(find, el.selectionEnd);
    if (n < 0) n = el.value.indexOf(find);
    setMiss(n < 0);
    if (n >= 0) {
      handle.current?.reveal(
        el.value.slice(0, n).split("\n").length + startLine - 1,
      );
      el.setSelectionRange(n, n + find.length);
    }
  };
  return (
    <>
      {find !== null && (
        <div className="solver-find">
          <input
            aria-label="Search in source"
            autoFocus
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              setMiss(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") next();
              if (e.key === "Escape") setFind(null);
            }}
          />
          {miss && <small>No match</small>}
          <button disabled={!find} onClick={next}>
            Next
          </button>
          <button onClick={() => setFind(null)}>Close</button>
        </div>
      )}
      <textarea
        key={docId}
        ref={input}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        wrap={wrap ? "soft" : "off"}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => {
          const el = e.currentTarget;
          const prefix = el.value.slice(0, el.selectionStart).split("\n");
          onInspect?.(
            startLine - 1 + prefix.length,
            (prefix.at(-1)?.length ?? 0) + 1,
          );
        }}
        onSelect={(e) => {
          const el = e.currentTarget;
          const first = el.value.slice(0, el.selectionStart).split("\n");
          onCursor?.({
            line: first.length,
            column: (first.at(-1)?.length ?? 0) + 1,
            selected: el.selectionStart !== el.selectionEnd,
            start: first.length,
            end: el.value.slice(0, el.selectionEnd).split("\n").length,
          });
        }}
      />
    </>
  );
}
