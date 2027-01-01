import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpenText,
  ChevronDown,
  CircleAlert,
  Keyboard,
  LoaderCircle,
  Repeat2,
} from "lucide-react";
import { dialogOpen } from "../lib/shortcuts";
import { api } from "../lib/api";
import {
  arrayFragment,
  comparisonAt,
  fragmentLimit,
  hasArrayChecks,
  type Draft,
  type Fragment,
  type Inverse,
  type Width,
} from "../lib/solver";
import { useLocalJob } from "../lib/useLocalJob";
import { useBinary, useFunctionAt } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { SourceBox, type EditorHandle } from "./SourceBox";
import { examples } from "./examples";
import { FragmentBar, KnownOutput } from "./ReitSource";
import { ReitGuide } from "./ReitGuide";
import { ReitResult } from "./ReitResult";
import { editFragment, inverseDraft, inverseRequest } from "./fragment";

const modes = [
  ["integer", "Word"],
  ["bytes", "Bytes"],
  ["assembly", "Assembly"],
] as const;

/** Writes the inverse of selected operations and checks it by replaying. */
export function Reit({
  active,
  selection,
  send,
}: {
  active: boolean;
  selection: Fragment | null;
  send: (file: Draft) => void;
}) {
  const [fragment, setFragment] = useState(selection ?? examples.word);
  const [previous, setPrevious] = useState<Fragment | null>(null);
  // Counts replaced fragments. Each one is a new document for the editor.
  const [doc, setDoc] = useState(0);
  const [inspected, setInspected] = useState<{
    line: number;
    column: number;
    fromMap?: boolean;
  } | null>(null);
  const [guide, showGuide] = useState(false);
  const editor = useRef<EditorHandle | null>(null);
  const { result, busy, error, run, reset } = useLocalJob<Inverse>();
  const binary = useBinary().data;

  const { listing, mode, source, startLine } = fragment;
  const array = result?.permutation;
  const indexed = mode !== "assembly" && (hasArrayChecks(source) || !!array);
  const keyed = !indexed && mode === "bytes" && /\bkey\b/.test(source);
  const limit = fragmentLimit(
    source,
    fragment.target,
    keyed && fragment.target.trim() ? fragment.key : "",
  );
  const problem = limit || error?.message;

  const canReturn = useWorkspace(
    (s) =>
      !!listing &&
      s.binaryId === listing.binaryId &&
      s.functionAddress === listing.functionAddress,
  );
  // A selection can cut off the declarations. The whole function has them.
  const incomplete =
    canReturn &&
    active &&
    indexed &&
    problem &&
    listing?.pane === "decompiler" &&
    !fragment.reference &&
    !fragment.target;
  const original = useFunctionAt(
    incomplete ? listing.functionAddress : null,
  ).data;
  const full =
    original && listing ? arrayFragment(original, listing.binaryId) : null;

  const edit = (fields: Partial<Fragment>) => {
    reset();
    setInspected(null);
    setFragment((current) => editFragment(current, fields));
  };
  const replace = (next: Fragment) => {
    reset();
    setInspected(null);
    setPrevious({ ...fragment, key: "" });
    setFragment({ ...next });
    setDoc((n) => n + 1);
  };
  const last = useRef(selection);
  useEffect(() => {
    if (!selection || selection === last.current) return;
    last.current = selection;
    replace(selection);
  }, [selection]);

  // The inverse follows the text after a short pause, and at once on Invert.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const analyze = () => {
    clearTimeout(timer.current);
    if (!source.trim() || limit) return;
    const body = JSON.stringify(inverseRequest(fragment, indexed, keyed));
    void run((signal) =>
      api<Inverse>("/reit", { method: "POST", signal, body }),
    );
  };
  useEffect(() => {
    if (active && !result && !problem && source.trim()) {
      const typed = fragment.reference === "manual" || fragment.target;
      const selected = !!fragment.reference || listing?.pane === "decompiler";
      const wait = indexed && !typed && selected ? 0 : 230;
      timer.current = setTimeout(analyze, wait);
    }
    return () => clearTimeout(timer.current);
  }, [fragment, active]);
  useEffect(() => {
    if (!active || guide) return;
    const press = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
      if (dialogOpen()) return;
      event.preventDefault();
      event.stopPropagation();
      analyze();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });

  /** The comparison to highlight in the source when a map appears. */
  const initialRange = () => {
    if (!active || !result || !array) return;
    if (inspected?.fromMap)
      return result.trace[comparisonAt(result.trace, inspected)];
    if (array.origin && !inspected) return result.trace[0];
  };
  const reveal: EditorHandle["reveal"] = (line, column, ...rest) => {
    if (array && column) setInspected({ line, column, fromMap: true });
    editor.current?.reveal(line, column, ...rest);
  };
  /** Selects one comparison of the map in the original RAW listing. */
  const openRaw = (index: number) => {
    if (listing?.pane !== "decompiler" || !result) return;
    const step = result.trace[index];
    // The first line of a fragment may start in the middle of a listing line.
    const column = (line: number, value: number) =>
      value + (line === startLine ? listing.range.startColumn - 1 : 0);
    const state = useWorkspace.getState();
    state.set({ mode: "RAW" });
    state.showPane("decompiler", {
      line: step.line,
      rawSelection: {
        startLineNumber: step.line,
        startColumn: column(step.line, step.column!),
        endLineNumber: step.end_line!,
        endColumn: column(step.end_line!, step.end_column!),
      },
    });
  };
  const rawListing =
    canReturn &&
    listing?.pane === "decompiler" &&
    array?.origin?.kind === "raw";
  return (
    <>
      <div className="solver-actions reit-actions">
        <label className="solver-picker">
          Examples
          <ChevronDown size={14} />
          <select
            value=""
            aria-label="REIT example"
            onChange={(e) => {
              if (e.target.value) replace(examples[e.target.value]);
            }}
          >
            <option disabled value="">
              Choose an example
            </option>
            <option value="word">8-bit word</option>
            <option value="indexed">Array checks</option>
            <option value="keyed">XOR + AES-GCM</option>
            <option value="listing">Intel assembly</option>
          </select>
        </label>
        <button
          className="solver-help"
          title="REIT reference"
          aria-label="REIT reference"
          onClick={() => showGuide(true)}
        >
          <BookOpenText size={15} />
          <span>Reference</span>
        </button>
        <button
          className="solver-build"
          title="Build inverse (Ctrl+Enter)"
          onClick={analyze}
          disabled={busy || !!limit || !fragment.source.trim()}
        >
          {busy ? (
            <LoaderCircle className="spin" size={15} />
          ) : (
            <Repeat2 size={16} />
          )}
          Invert
        </button>
      </div>
      <div className="solver-split reit-split">
        <section className="solver-left reit-left">
          <header className="solver-pane-head reit-mode">
            {modes.map(([id, title]) => (
              <button
                key={id}
                aria-pressed={(indexed ? "bytes" : fragment.mode) === id}
                disabled={indexed && id !== "bytes"}
                onClick={() => {
                  if (!indexed && id !== fragment.mode)
                    edit({ mode: id, target: "", key: "" });
                }}
              >
                {title}
              </button>
            ))}
            <span className="spacer" />
            {indexed && <span className="index-mode">Index map</span>}
            {!indexed && fragment.mode === "integer" && (
              <select
                aria-label="Word width"
                value={fragment.width}
                onChange={(e) =>
                  edit({ width: Number(e.target.value) as Width })
                }
              >
                {[8, 16, 32, 64].map((n) => (
                  <option value={n} key={n}>
                    {n} bit
                  </option>
                ))}
              </select>
            )}
            {fragment.mode === "assembly" && (
              <select
                aria-label="REIT architecture"
                value={fragment.architecture}
                onChange={(e) =>
                  edit({
                    architecture: e.target.value as Fragment["architecture"],
                  })
                }
              >
                <option value="auto">Auto</option>
                <option value="intel">Intel</option>
                <option value="att">AT&amp;T</option>
                <option value="arm64">ARM64</option>
              </select>
            )}
          </header>
          <FragmentBar
            fragment={fragment}
            canReturn={canReturn}
            previous={previous}
            replace={replace}
          />
          <SourceBox
            handle={editor}
            value={fragment.source}
            docId={doc}
            label="REIT source"
            startLine={fragment.startLine}
            initialRange={initialRange()}
            onInspect={(line, column) => setInspected({ line, column })}
            onChange={(source) => edit({ source })}
            language={
              fragment.mode === "assembly"
                ? "plaintext"
                : (fragment.language ?? "python")
            }
          />
          <KnownOutput
            key={doc}
            fragment={fragment}
            result={result}
            indexed={indexed}
            keyed={keyed}
            busy={busy}
            edit={edit}
          />
        </section>
        <section className="solver-right reit-right" aria-label="Inverse">
          {result ? (
            <ReitResult
              inspect={inspected}
              result={result}
              open={() => send(inverseDraft(result, fragment, binary))}
              jump={reveal}
              swap={() =>
                edit({
                  swapArrays: !fragment.swapArrays,
                  target: "",
                  reference:
                    listing?.pane === "decompiler" && !fragment.reference
                      ? undefined
                      : "manual",
                })
              }
              openRaw={rawListing ? openRaw : undefined}
            />
          ) : problem ? (
            <Problem text={problem} reveal={reveal}>
              {full && full.source !== source && (
                <button onClick={() => replace(full)}>
                  Map bytes in {original?.name}
                </button>
              )}
              {indexed && fragment.target.trim() && (
                <button
                  onClick={() => edit({ target: "", reference: "manual" })}
                >
                  Clear reference bytes
                </button>
              )}
            </Problem>
          ) : source.trim() ? (
            <div className="reit-pending" role="status">
              <LoaderCircle className="spin" size={22} />
              Reading operations…
            </div>
          ) : (
            <div className="reit-pending" role="status">
              <Keyboard size={27} />
              <strong>Paste a fragment or condition</strong>
              <p>
                Use one sequence of operations or a C function comparing two
                byte arrays. REIT will write the inverse in Python.
              </p>
              <button onClick={() => replace(examples.word)}>
                Try example
              </button>
            </div>
          )}
        </section>
      </div>
      {guide && <ReitGuide close={() => showGuide(false)} />}
    </>
  );
}

/** Why there is no inverse, and what can be done about it. */
function Problem({
  text,
  reveal,
  children,
}: {
  text: string;
  reveal: EditorHandle["reveal"];
  children: ReactNode;
}) {
  const line = Number(text.match(/^Line (\d+)/)?.[1]);
  return (
    <div className="reit-pending" role="alert">
      <CircleAlert size={26} />
      <strong>Cannot verify this selection</strong>
      <p>{text}</p>
      {children}
      {line > 0 && (
        <button onClick={() => reveal(line)}>Go to line {line}</button>
      )}
    </div>
  );
}
