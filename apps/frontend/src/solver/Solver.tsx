import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  BookOpenText,
  CircleAlert,
  Code2,
  Download,
  FolderOpen,
  LoaderCircle,
  Play,
  RefreshCw,
  Repeat2,
  ShieldCheck,
  Square,
  SquareTerminal,
} from "lucide-react";
import { api } from "../lib/api";
import { notify, reason } from "../lib/notice";
import { fragmentLimit, hasArrayChecks, type Fragment } from "../lib/solver";
import { useWorkspace } from "../lib/store";
import { useLocalJob } from "../lib/useLocalJob";
import { StandardInput } from "./StandardInput";
import { Terminal } from "./Terminal";
import { EditorStatus } from "./EditorStatus";
import { fromSelection, limit, sample } from "./examples";
import { Grip } from "./Grip";
import { Library } from "./Library";
import { Reit } from "./Reit";
import {
  checkReferenceInput,
  standardInput,
  useRunner,
  type Catalog,
  type Document,
} from "./runner";
import { SourceBox, type Cursor, type EditorHandle } from "./SourceBox";
import { Tabs } from "./Tabs";
import { CloseTabDialog, QuitDialog, useCloseWarning } from "./unsaved";
import { readSource, useDocuments } from "./useDocuments";
import { useSolverKeys } from "./useSolverKeys";
import "../styles/solver.css";
import "../styles/console.css";
import "../styles/reit.css";
import "../styles/index-map.css";

const start: Cursor = { line: 1, column: 1, start: 1, end: 1, selected: false };
const sizeOf = (text: string) => new TextEncoder().encode(text).length;

/** Printed output that can stand for the known result of the selection. */
function printedTarget(part: Fragment, stdout: string) {
  const printed = stdout.trim();
  const number =
    part.mode === "bytes"
      ? /^(?:[0-9a-f]{2}\s*)+$/i
      : /^(?:0x[0-9a-f]+|0b[01]+|\d+)$/i;
  return !fragmentLimit(part.source, printed) && number.test(printed)
    ? printed
    : null;
}

export default function Solver({ active }: { active: boolean }) {
  const [showReit, setShowReit] = useState(false),
    [reitOpened, setReitOpened] = useState(false);
  const [fragment, setFragment] = useState<Fragment | null>(null);
  const [dialog, setDialog] = useState<"library" | "quit" | Document | null>(
    null,
  );
  const [cursor, setCursor] = useState(start);
  const [wrap, setWrap] = useState(
    () => window.matchMedia("(max-width: 800px)").matches,
  );
  const [split, setSplit] = useState(60);
  const [fileError, setFileError] = useState<string | null>(null);
  const editor = useRef<EditorHandle | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lastSelection = useRef<string | null>(null);

  const documents = useDocuments(() => {
    setCursor(start);
    setFileError(null);
    setShowReit(false);
  });
  const { files, file, add, update } = documents;
  const edited = files.filter((f) => f.dirty);
  const askToQuit = useCallback(() => setDialog("quit"), []);
  useCloseWarning(edited.length > 0, askToQuit);

  const runner = useRunner();
  const log = runner.logs[file.id];
  const locked = runner.busy !== null;

  const runtimes = useLocalJob<Catalog>();
  const catalog = runtimes.result;
  const runtime = catalog?.runtimes.find((r) => r.language === file.language);
  const unavailable = runtimes.error?.message || runtime?.reason;
  const refresh = (query: string) =>
    void runtimes.run((signal) =>
      api<Catalog>(`/solver/runtimes?${query}`, { signal }),
    );
  const recheck = () => refresh("refresh=true");

  const max = catalog?.limits.input_bytes ?? limit;
  const tooLong = (doc: Document) =>
    sizeOf(doc.source) > max || sizeOf(standardInput(doc)) > max;
  const over = useMemo(() => tooLong(file), [file, max]);
  const reference = useMemo(() => checkReferenceInput(file), [file]);
  const ready =
    runtime?.ready && file.source.trim() && !over && !reference?.issue;

  const request = useWorkspace((s) => s.solverRequest);
  useEffect(() => {
    if (active && !showReit && !runtime && request?.kind !== "reit")
      refresh(`language=${file.language}`);
  }, [active, showReit, file.language]);
  // Another screen sent code here, to run or to invert.
  useEffect(() => {
    const { solverRequest, set } = useWorkspace.getState();
    if (!active || !request || solverRequest !== request) return;
    set({ solverRequest: null });
    if (request.kind === "reit") {
      lastSelection.current = null;
      openReit();
      if (request.fragment) setFragment(request.fragment);
    } else {
      setShowReit(false);
      if (request.file) add(request.file);
    }
  }, [request, active]);
  useEffect(() => {
    const page = panel.current?.closest(".solver-page");
    if (active && page) page.scrollTop = 0;
  }, [active, showReit, file.id]);

  function openReit() {
    setReitOpened(true);
    setShowReit(true);
  }
  function close(doc: Document) {
    if (runner.busy === doc.id) return;
    runner.clear(doc.id);
    documents.remove(doc.id);
    setDialog(null);
  }
  function openFile(local: File) {
    readSource(local).then(add, (error) => setFileError(reason(error)));
  }

  // Monaco can deliver the next shortcut before React commits the last edit.
  // Never run or save an older buffer, even when the first edit is a paste.
  function snapshot() {
    const source = editor.current?.read(file.id);
    return source === undefined || source === file.source
      ? file
      : { ...file, source, rev: file.rev + 1 };
  }

  /** Hands the selected operations to REIT. Going back to it without a new
   *  selection keeps what was changed there, unless `again` is set. */
  function invert(again = false) {
    const part = editor.current?.selection();
    if (part) {
      const issue = fragmentLimit(part.source);
      setFileError(issue ?? null);
      if (issue) return;
      const value = fromSelection(part, file);
      const current =
        log?.rev === snapshot().rev && log.result?.status === "ok";
      if (current && !hasArrayChecks(value.source)) {
        const target = printedTarget(value, log.stdout);
        if (target) Object.assign(value, { target, fromStdout: true });
      }
      const selection = JSON.stringify([
        file.id,
        file.rev,
        value.source,
        value.startLine,
        value.target,
      ]);
      if (again || selection !== lastSelection.current) setFragment(value);
      lastSelection.current = selection;
    }
    openReit();
  }

  const focusInput = () =>
    panel.current
      ?.querySelector<HTMLTextAreaElement>(".solver-input > textarea")
      ?.focus();
  function run() {
    if (locked || !runtime?.ready) return;
    const draft = snapshot();
    if (!draft.source.trim() || tooLong(draft)) return;
    if (checkReferenceInput(draft)?.issue) {
      focusInput();
      return;
    }
    void runner.run(draft);
    if (window.matchMedia("(max-width:650px)").matches)
      panel.current
        ?.querySelector(".solver-terminal")
        ?.scrollIntoView({ block: "nearest" });
  }
  const save = () => documents.save(snapshot());
  const openPicker = () => picker.current?.click();

  useSolverKeys(active && !showReit && dialog === null, locked, {
    run,
    save,
    stop: () => void runner.stop(),
    open: openPicker,
    find: () => editor.current?.find(),
    invert: () => {
      if (editor.current?.selection()) invert(true);
      else notify("Select the operations to invert first.");
    },
  });

  const problem =
    fileError ||
    (over ? "Source and stdin are each limited to 128 KiB." : unavailable);
  return (
    <section
      className="solver-page"
      aria-label="Solver workspace"
      data-reit={showReit}
    >
      <div className="solver-heading">
        <h1>
          <SquareTerminal size={22} />
          Solver
        </h1>
        <nav aria-label="Solver mode">
          <button aria-pressed={!showReit} onClick={() => setShowReit(false)}>
            <Code2 size={15} />
            Editor
          </button>
          <button
            aria-pressed={showReit}
            title={cursor.selected ? "Invert selection" : "Open REIT"}
            onClick={() => {
              if (!showReit) invert();
            }}
          >
            <Repeat2 size={16} />
            REIT
          </button>
        </nav>
      </div>
      <div className="solver-shell" hidden={showReit}>
        <div className="solver-actions">
          <input
            hidden
            type="file"
            accept=".py,.c,.cpp,.cc,.cxx,.rs,.js,.java,.lua"
            ref={picker}
            aria-label="Open source file"
            onChange={(e) => {
              const local = e.target.files?.[0];
              e.target.value = "";
              if (local) openFile(local);
            }}
          />
          <button
            className="solver-help"
            title="Installed libraries and examples"
            aria-label="Libraries and examples"
            onClick={() => setDialog("library")}
          >
            <BookOpenText size={15} />
            <span>Libraries</span>
          </button>
          <button
            className="icon-button"
            title="Open source file (Ctrl+Shift+O)"
            aria-label="Open solver file"
            onClick={openPicker}
          >
            <FolderOpen size={16} />
          </button>
          <button
            className="icon-button"
            title="Save source (Ctrl+S)"
            aria-label="Save solver file"
            onClick={save}
          >
            <Download size={16} />
          </button>
          {locked ? (
            <button
              className="solver-stop"
              disabled={runner.stopping}
              title="Stop (Esc)"
              onClick={() => void runner.stop()}
            >
              <Square size={12} fill="currentColor" />
              {runner.stopping ? "Stopping…" : "Stop"}
            </button>
          ) : (
            <button
              className="solver-run primary"
              title={
                unavailable || reference?.issue || "Run solver (Ctrl+Enter)"
              }
              aria-label="Run solver"
              disabled={!ready}
              onClick={run}
            >
              {runtimes.busy ? (
                <LoaderCircle size={14} className="spin" />
              ) : (
                <Play size={13} fill="currentColor" />
              )}
              Run <kbd>Ctrl ↵</kbd>
            </button>
          )}
        </div>
        <div
          className="solver-split editor-split"
          ref={panel}
          style={{ "--split": split + "%" } as CSSProperties}
        >
          <section className="solver-left editor-left">
            <Tabs
              files={files}
              file={file}
              running={runner.busy}
              catalog={catalog}
              visible={active && !showReit}
              select={documents.select}
              close={(doc) => (doc.dirty ? setDialog(doc) : close(doc))}
              add={() => add(sample(file.language, true))}
              pickLanguage={documents.pickLanguage}
            />
            {problem && (
              <div role="alert" className="solver-error">
                <CircleAlert size={14} />
                <span>{problem}</span>
                {fileError ? (
                  <button onClick={() => setFileError(null)}>Dismiss</button>
                ) : (
                  !over && <button onClick={recheck}>Retry</button>
                )}
              </div>
            )}
            <SourceBox
              handle={editor}
              label="Solver source"
              value={file.source}
              docId={file.id}
              keep={files.map((f) => f.id)}
              language={file.language}
              wrap={wrap}
              onChange={(source) => update({ source })}
              onCursor={setCursor}
            />
            <EditorStatus
              cursor={cursor}
              editor={editor}
              source={file.source}
              wrap={wrap}
              setWrap={setWrap}
              invert={() => invert(true)}
            />
          </section>
          <Grip split={split} setSplit={setSplit} panel={panel} />
          <section className="solver-right editor-right">
            <StandardInput
              key={file.id}
              file={file}
              reference={reference}
              update={update}
            />
            <Terminal
              key={"out-" + file.id}
              log={log}
              busy={runner.busy === file.id}
              missingBytes={reference?.issue ? reference.bytes : undefined}
              referenceInput={
                active &&
                file.source === file.referenceInput?.source &&
                !file.stdin.trim()
                  ? file.referenceInput
                  : undefined
              }
              origin={file.referenceOrigin}
              rev={file.rev}
              expected={file.expected}
              compare={(expected) => update({ expected })}
              clear={() => runner.clear(file.id)}
              reuse={(stdin, referenceOrigin) => {
                update({ stdin, referenceOrigin });
                focusInput();
              }}
              reveal={(line, column) => editor.current?.reveal(line, column)}
            />
          </section>
          <footer className="solver-environment">
            <button
              className="icon-button"
              disabled={runtimes.busy}
              title="Recheck local languages"
              aria-label="Recheck local languages"
              onClick={recheck}
            >
              <RefreshCw className={runtimes.busy ? "spin" : ""} size={13} />
            </button>
            <span>
              {runtimes.busy
                ? "Checking local runtimes…"
                : (runtime?.version ?? "Runtime unavailable")}
            </span>
            <span className="spacer" />
            <ShieldCheck size={14} />
            <span>Local only</span>
            {catalog && (
              <span>
                {catalog.limits.run_seconds}s ·{" "}
                {catalog.limits.output_bytes / 1024} KiB output
              </span>
            )}
          </footer>
        </div>
      </div>
      {reitOpened && (
        <div className="solver-shell" hidden={!showReit}>
          <Reit active={active && showReit} selection={fragment} send={add} />
        </div>
      )}
      {dialog === "library" ? (
        <Library
          language={file.language}
          close={() => setDialog(null)}
          add={add}
        />
      ) : dialog === "quit" ? (
        <QuitDialog
          edited={edited}
          cancel={() => setDialog(null)}
          review={(doc) => {
            setDialog(null);
            useWorkspace.getState().set({ view: "solver" });
            documents.select(doc.id);
          }}
        />
      ) : (
        dialog && (
          <CloseTabDialog
            keep={() => setDialog(null)}
            save={() =>
              documents.save(dialog, () =>
                setDialog((open) => (open === dialog ? null : open)),
              )
            }
            discard={() => close(dialog)}
          />
        )
      )}
    </section>
  );
}
