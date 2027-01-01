import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  BookOpenText,
  Braces,
  ChevronDown,
  FileCode2,
  LoaderCircle,
  RotateCcw,
  Repeat2,
  Search,
  X,
} from "lucide-react";
import { dialogOpen, keyOf } from "../lib/shortcuts";
import { api } from "../lib/api";
import { selectionOf, toReit } from "../lib/solver";
import { useWorkspace } from "../lib/store";
import type {
  Architecture,
  Project,
  Translation,
  ValueSample,
} from "../lib/types";
import { useLocalJob } from "../lib/useLocalJob";
import { ScalarCalculator } from "../values/ScalarCalculator";
import { SourceActions } from "../values/SourceActions";
import { ListingFind } from "../code/ListingFind";
import { GeneratedC } from "./GeneratedC";
import { ListingInput } from "./ListingInput";
import { Sidebar } from "./Sidebar";
import { SyntaxGuide } from "./SyntaxGuide";

const examples = [
  {
    id: "intel",
    name: "Intel",
    source: "mov eax, edi\nxor eax, 0x538a9f3d\nrol eax, 5\nadd eax, 0x11\nret",
  },
  {
    id: "att",
    name: "AT&T",
    source: "movl %edi, %eax\nxorl $0x53, %eax\naddl $0x11, %eax\nretq",
  },
  {
    id: "arm64",
    name: "ARM64",
    source: "add w0, w0, #17\neor w0, w0, #0xff\nror w0, w0, #4\nret",
  },
  {
    id: "byte",
    name: "Byte",
    source: "mov al, 0x41\nxor al, 0x53\nadd al, 17\nret",
  },
];
const architectures = { intel: "Intel", att: "AT&T", arm64: "ARM64" };

// The height of one line in the source field.
const LINE = 25;

interface Props {
  projects: Project[];
  onImport: () => void;
  onCreate: () => void;
}
export function AssemblyPad({ projects, onImport, onCreate }: Props) {
  const state = useWorkspace(
    useShallow((s) => ({
      binaryId: s.binaryId,
      padRequest: s.padRequest,
      view: s.view,
      set: s.set,
    })),
  );
  const [source, setSource] = useState(examples[0].source);
  const [exampleId, setExampleId] = useState<string | null>("intel");
  const [arch, setArch] = useState<Architecture>("auto");
  const [showHelp, setHelp] = useState(false);
  const [findText, setFindText] = useState<string | null>(null);
  const [sourceLine, setSourceLine] = useState<number | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [trace, setTrace] = useState<ValueSample["trace"] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [draftInputs, setDraftInputs] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [undo, setUndo] = useState<{
    source: string;
    arch: Architecture;
    exampleId: string | null;
  } | null>(null);
  const [paused, setPaused] = useState(false);
  const [revision, setRevision] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const { result: out, error, run, reset, busy } = useLocalJob<Translation>();
  // Identical code pasted by a user does not opt into sample arguments.
  const isExample = exampleId !== null;
  const active = out?.listing.find((item) => item.value_id === step);
  const currentLine = active?.line ?? sourceLine;
  const outputId = target ?? out?.output.id;
  const selection = out?.listing.find((line) => line.value_id === outputId);
  // Do not truncate a paste. A truncated arithmetic block may have a valid,
  // completely different result, especially if the return was cut off.
  const tooLong = source.length > 16384;
  const open =
    state.view === "pad" || (!state.binaryId && state.view === "workspace");
  function replace(
    text: string,
    architecture: Architecture,
    save = false,
    example: string | null = null,
  ) {
    reset();
    setStep(null);
    setSourceLine(null);
    setFindText(null);
    setTrace(null);
    setDraftInputs(new Map());
    setTarget(null);
    setPaused(false);
    if (save && (text !== source || example !== exampleId))
      setUndo({ source, arch, exampleId });
    setExampleId(example);
    setSource(text);
    setArch(architecture);
    setRevision((n) => n + 1);
  }
  useEffect(() => {
    if (!open || !state.padRequest) return;
    replace(state.padRequest, "auto", true);
    state.set({ padRequest: null });
    input.current?.scrollTo(0, 0);
    input.current?.closest(".pad-page")?.scrollTo(0, 0);
  }, [open, state.padRequest]);
  useEffect(() => {
    if (tooLong || !source.trim() || paused || !open || out || error) return;
    const timeout = setTimeout(
      () =>
        void run((signal) =>
          api<Translation>("/assembly", {
            method: "POST",
            body: JSON.stringify({
              source,
              architecture: arch,
              preview: isExample ? "example" : "constant",
            }),
            signal,
          }),
        ),
      isExample ? 10 : 170,
    );
    return () => clearTimeout(timeout);
  }, [
    source,
    arch,
    revision,
    paused,
    open,
    out,
    error,
    run,
    isExample,
    tooLong,
  ]);
  function openFind() {
    const editor = input.current;
    const current = editor
      ?.closest(".pad-main")
      ?.querySelector<HTMLInputElement>(".listing-find input");
    if (current) {
      current.focus();
      current.select();
      return;
    }
    const text =
      editor?.value.slice(editor.selectionStart, editor.selectionEnd).trim() ??
      "";
    setFindText(text.length <= 128 && !text.includes("\n") ? text : "");
  }
  useEffect(() => {
    if (!open || tooLong) return;
    function shortcut(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || keyOf(e) !== "f") return;
      if (dialogOpen()) return;
      e.preventDefault();
      openFind();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open, tooLong]);
  function selectStep(id: string | null, line?: number) {
    setStep(id);
    setSourceLine(line ?? null);
    const row = line ?? out?.listing.find((s) => s.value_id === id)?.line;
    const area = input.current;
    if (!area || !row) return;
    const top = (row - 1) * LINE,
      bottom = area.scrollTop + area.clientHeight;
    if (area.scrollTop > top || bottom < top + LINE + 22)
      area.scrollTop = top - area.clientHeight / 2 + 22;
  }
  const computed = new Map(trace?.map((row) => [row.id, row.value]));
  const valueAt = (id: string) => computed.get(id) ?? out?.values[id]?.value;
  const placeholder = () => {
    if (tooLong)
      return (
        <>
          <strong>Listing too long</strong>
          <p>
            Keep up to 16,384 characters. The full text is still in the editor.
          </p>
        </>
      );
    if (error)
      return (
        <>
          <strong>Cannot translate this block</strong>
          <p>{error.message}</p>
          <button onClick={() => replace(source, arch, false, exampleId)}>
            Retry
          </button>
        </>
      );
    if (busy)
      return (
        <>
          <LoaderCircle size={18} className="spin" />
          Translating locally…
          <button
            onClick={() => {
              reset();
              setPaused(true);
            }}
          >
            Cancel
          </button>
        </>
      );
    if (paused)
      return <button onClick={() => setPaused(false)}>Translate</button>;
    return source.trim()
      ? "Waiting for input…"
      : "Start with a listing or pick an example.";
  };
  return (
    <div className="pad-page scroll-pane">
      <div className="pad-layout">
        <Sidebar
          projects={projects}
          onImport={onImport}
          onCreate={onCreate}
          find={tooLong ? undefined : openFind}
        />
        <div className="pad-main">
          <div className="pad-title">
            <div>
              <h1>Assembly pad</h1>
              <p>Paste assembly to see C and follow each calculation.</p>
            </div>
            <div className="pad-tools">
              <button
                className="pad-help"
                aria-label="Search assembly pad"
                title="Find in listing and calculated values · Ctrl F"
                aria-expanded={findText !== null}
                disabled={tooLong}
                onClick={openFind}
              >
                <Search size={15} />
                Find <kbd>Ctrl F</kbd>
              </button>
              <button
                className="pad-help"
                aria-expanded={showHelp}
                onClick={() => setHelp((v) => !v)}
              >
                <BookOpenText size={15} />
                Supported syntax
              </button>
            </div>
          </div>
          {showHelp && <SyntaxGuide close={() => setHelp(false)} />}
          <div className="pad-document">
            {findText !== null && (
              <ListingFind
                initialText={findText}
                source={source}
                program={out}
                trace={trace}
                jump={selectStep}
                close={() => {
                  setFindText(null);
                  input.current?.focus({ preventScroll: true });
                }}
              />
            )}
            <div className="pad-editors">
              <div className="pad-source">
                <div className="pad-editor-header">
                  <h2>
                    <FileCode2 size={16} />
                    Assembly
                  </h2>
                  <label className="pad-select">
                    <select
                      aria-label="Assembly architecture"
                      value={arch}
                      onChange={(e) =>
                        replace(
                          source,
                          e.target.value as Architecture,
                          false,
                          exampleId,
                        )
                      }
                    >
                      <option value="auto">Auto</option>
                      <option value="intel">Intel</option>
                      <option value="att">AT&amp;T</option>
                      <option value="arm64">ARM64</option>
                    </select>
                    <ChevronDown size={13} />
                  </label>
                  <span className="spacer" />
                  <button
                    className="pad-reit"
                    title="Invert selected assembly or the whole listing"
                    aria-label="Open assembly in REIT"
                    disabled={!source.trim()}
                    onClick={() => {
                      const part = selectionOf(input.current);
                      const output =
                        !part &&
                        out &&
                        trace?.find((t) => t.id === out.output.id)?.value;
                      toReit(
                        part || { source, startLine: 1 },
                        part ? "Pad selection" : "Assembly pad",
                        {
                          mode: "assembly",
                          architecture: arch,
                          target: output || "",
                        },
                      );
                    }}
                  >
                    <Repeat2 size={14} />
                    <span>REIT</span>
                  </button>
                  {undo && (
                    <button
                      className="icon-button"
                      aria-label="Restore previous listing"
                      title="Restore previous listing"
                      onClick={() => {
                        replace(undo.source, undo.arch, false, undo.exampleId);
                        setUndo(null);
                      }}
                    >
                      <RotateCcw size={14} />
                    </button>
                  )}
                  <button
                    className="icon-button"
                    disabled={!source}
                    title="Clear listing"
                    aria-label="Clear listing"
                    onClick={() => {
                      replace("", arch, true);
                      input.current?.focus();
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
                <ListingInput
                  area={input}
                  source={source}
                  tooLong={tooLong}
                  invalid={!!error}
                  current={currentLine}
                  visible={open}
                  change={(text) => replace(text, arch)}
                  choose={(line) => {
                    const row = out?.listing.find((t) => t.line === line);
                    if (out) selectStep(row?.value_id ?? null, line);
                  }}
                />
                <div className="pad-samples">
                  <span>Examples</span>
                  {examples.map((example) => (
                    <button
                      key={example.id}
                      aria-pressed={exampleId === example.id}
                      onClick={() =>
                        replace(example.source, "auto", true, example.id)
                      }
                    >
                      {example.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pad-generated">
                <div className="pad-editor-header">
                  <h2>
                    <Braces size={16} />C output
                  </h2>
                  {out && (
                    <span className="muted">
                      {architectures[out.architecture]} · {out.width}-bit
                    </span>
                  )}
                  <span className="spacer" />
                  {out && (
                    <SourceActions
                      source={out.code}
                      filename="vera_compute.c"
                      values={out.calculation?.arguments.map(
                        (arg) =>
                          draftInputs.get(arg.id) ??
                          out.calculation?.solutions[0]?.inputs[arg.id] ??
                          "",
                      )}
                    />
                  )}
                </div>
                {!out ? (
                  <div
                    className="pad-placeholder"
                    role={error || tooLong ? "alert" : "status"}
                  >
                    {placeholder()}
                  </div>
                ) : (
                  <GeneratedC
                    translation={out}
                    step={step}
                    outputId={outputId!}
                    valueAt={valueAt}
                    select={selectStep}
                    setTarget={setTarget}
                  />
                )}
              </div>
            </div>
            {out && outputId && (
              <>
                {out.warnings?.map((note) => (
                  <div className="pad-note" key={note} role="note">
                    {note}
                  </div>
                ))}
                <div className="pad-target">
                  <span>Expression</span>
                  <code>
                    {selection?.name ?? out.output.text} ={" "}
                    {out.values[outputId].expression}
                  </code>
                  {target && (
                    <button
                      className="text-link"
                      onClick={() => {
                        setTarget(null);
                        setStep(null);
                      }}
                    >
                      Use result
                    </button>
                  )}
                </div>
                <ScalarCalculator
                  program={out}
                  key={outputId}
                  valueId={outputId}
                  initialResult={
                    out.output.id === outputId && !draftInputs.size
                      ? out.calculation
                      : undefined
                  }
                  example={isExample}
                  defaultInputs={draftInputs}
                  onEditInputs={(entries) =>
                    setDraftInputs(
                      (current) =>
                        new Map([...current, ...Object.entries(entries)]),
                    )
                  }
                  selectedStep={step}
                  onStep={selectStep}
                  onTrace={setTrace}
                  calculate={async (calculation, signal) => {
                    const translated = await api<Translation>("/assembly", {
                      method: "POST",
                      body: JSON.stringify({
                        source,
                        architecture: arch,
                        calculation,
                      }),
                      signal,
                    });
                    if (!translated.calculation)
                      throw new Error(
                        "Calculation is missing from the service response.",
                      );
                    return translated.calculation;
                  }}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
