import { lazy, Suspense, useMemo } from "react";
import {
  Braces,
  Copy,
  CornerDownRight,
  Focus,
  Pin,
  Repeat2,
  Search,
  Sigma,
  Sparkles,
  X,
} from "lucide-react";
import { usePatchedCode } from "../edits/patches";
import { PatchedNotice } from "../edits/PatchedNotice";
import { copyText } from "../lib/clipboard";
import { useFunction, useFunctions } from "../lib/queries";
import { arrayFragment } from "../lib/solver";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail, Operation } from "../lib/types";
import { Empty, ErrorState, Loading } from "../ui/Common";
import { opValue, returnValue } from "../values/values";
import { inspectReturn } from "../values/inspectReturn";
import { AssemblyListing } from "./AssemblyListing";
import { CSource } from "./CSource";
import { Deobfuscation } from "./Deobfuscation";
import { PcodePane } from "./PcodePane";
import { Reader } from "./Reader";
import { readerLines, useNames } from "./reader";
import { renamedSymbols } from "./selection";
import { SlicePane } from "./SlicePane";

const RawEditor = lazy(() => import("./RawEditor"));

type Kind = "decompiler" | "assembly" | "pcode";

const modes = [
  { id: "READ", hint: "Click a variable for its value" },
  { id: "RAW", hint: "Hex-Rays pseudocode" },
  {
    id: "C99",
    hint: "C export",
    title: "Export the return expression as a C99 function",
  },
  {
    id: "CLEAN",
    label: "DEOBF",
    icon: Sparkles,
    hint: "Proven rewrites & obfuscation findings",
  },
  { id: "FOCUS", icon: Focus, hint: "SSA dependency slice" },
] as const;

/** One function as C, assembly or P-code. */
export function CodePane({ kind = "decompiler" }: { kind?: Kind }) {
  const pending = useWorkspace((s) => s.pendingFunction);
  const address = useWorkspace((s) => s.functionAddress);
  const showPane = useWorkspace((s) => s.showPane);
  const query = useFunction();
  if (pending)
    return (
      <div className="pending-function" role="status">
        <Loading>
          Opening <strong title={pending.label}>{pending.label}</strong> after
          indexing…
        </Loading>
        <button className="text-link" onClick={() => showPane("overview")}>
          Cancel navigation
        </button>
      </div>
    );
  if (!address)
    return (
      <Empty title="Select a function">
        Browse the function list or use <kbd>Ctrl K</kbd> to navigate.
      </Empty>
    );
  if (query.isPending) return <Loading>Decompiling function with IDA…</Loading>;
  if (query.isError)
    return <ErrorState error={query.error} retry={() => query.refetch()} />;
  return <Code kind={kind} fn={query.data} />;
}

function Code({ kind, fn }: { kind: Kind; fn: FunctionDetail }) {
  const state = useWorkspace();
  const names = useNames((s) => s.names);
  const functions = useFunctions().data;
  const renamed = useMemo(() => renamedSymbols(functions), [functions]);

  // The reader draws every token as an element. Huge functions stay in RAW.
  const small = fn.line_map.length <= 18000 && fn.pseudocode.length <= 200000;
  const mode =
    kind !== "decompiler" || (state.mode === "READ" && !small)
      ? "RAW"
      : state.mode;
  const lines = useMemo(
    () =>
      kind === "decompiler" && small && state.binaryId
        ? readerLines(fn, state.binaryId, names, renamed)
        : [],
    [kind, small, fn, state.binaryId, names, renamed],
  );
  const listed = kind === "decompiler" && (mode === "READ" || mode === "RAW");
  const byteMap = useMemo(
    () =>
      listed && state.binaryId
        ? arrayFragment(fn, state.binaryId, mode === "READ")
        : null,
    [listed, fn, state.binaryId, mode],
  );

  const returned = returnValue(fn);
  const selectOperation = (op: Operation) => {
    const value = opValue(op);
    if (kind === "pcode" && value) {
      const label = op.opcode === "RETURN" ? "Return value" : undefined;
      state.inspect({ valueId: value.id, label }, op.address, op.id);
    } else if (op.function_address && op.function_address !== fn.address) {
      state.navigate(op.function_address);
      state.set({
        mode: "RAW",
        selectedOp: op.original_id || null,
        address: op.address,
      });
    } else
      state.set({
        selectedOp: op.synthetic ? null : (op.original_id ?? op.id),
        address: op.address,
        inspection: null,
      });
  };
  const copy = () => {
    if (kind === "assembly")
      return copyText(
        fn.instructions.map((i) => i.text).join("\n"),
        "Assembly",
      );
    const shown =
      mode === "READ" ? lines.map((l) => l.text).join("\n") : fn.pseudocode;
    return copyText(shown, "Pseudocode");
  };
  const copyLabel = kind === "assembly" ? "Copy assembly" : "Copy pseudocode";

  const hint = () => {
    if (state.mode === "READ" && !small) return "Large function · RAW view";
    const token = state.inspection?.token;
    if (state.mode === "READ" && token) return `Line ${token.line}`;
    return modes.find((m) => m.id === state.mode)?.hint;
  };
  const body = () => {
    if (kind === "assembly")
      return <AssemblyListing fn={fn} renamed={renamed} />;
    if (kind === "pcode")
      return <PcodePane key={fn.address} fn={fn} onSelect={selectOperation} />;
    switch (mode) {
      case "READ":
        return <Reader fn={fn} lines={lines} />;
      case "RAW":
        return (
          <Suspense fallback={<Loading>Loading source editor…</Loading>}>
            <RawEditor fn={fn} />
          </Suspense>
        );
      case "C99":
        return <CSource fn={fn} inspectReturn={() => inspectReturn(fn)} />;
      case "CLEAN":
        return <Deobfuscation />;
      case "FOCUS":
        return <SlicePane onSelect={selectOperation} />;
    }
  };

  return (
    <div className="code-pane panel-fill">
      <div className="code-toolbar">
        <div className="code-breadcrumb">
          <span>{renamed.get(fn.name) ?? fn.name}</span>
          <CornerDownRight size={12} />
          <code>{fn.address}</code>
        </div>
        <div className="code-actions">
          {byteMap && (
            <button
              className="listing-reit"
              title="Open the indexed comparisons in REIT"
              onClick={() =>
                state.set({
                  view: "solver",
                  solverRequest: { kind: "reit", fragment: { ...byteMap } },
                })
              }
            >
              <Repeat2 size={14} /> Map bytes
            </button>
          )}
          {kind === "assembly" && (
            <button
              onClick={() => {
                state.set({ mode: "READ" });
                state.showPane("decompiler");
              }}
            >
              <Braces size={14} /> Show C
            </button>
          )}
          {kind === "decompiler" && returned && (
            <button
              className="inspect-return"
              title="Inspect the return expression and its inputs"
              onClick={() => inspectReturn(fn)}
            >
              <Sigma size={14} />
              Return value
            </button>
          )}
          <button
            aria-label="Search this function"
            title="Search in function · Ctrl Shift F"
            className="icon-button"
            onClick={() =>
              state.set({
                palette: true,
                searchPreset: { scope: "code", text: "" },
              })
            }
          >
            <Search size={14} />
          </button>
          {(kind === "assembly" || listed) && (
            <button
              className="icon-button"
              aria-label={copyLabel}
              title={copyLabel}
              onClick={() => void copy()}
            >
              <Copy size={14} />
            </button>
          )}
        </div>
      </div>
      {kind === "decompiler" && (
        <>
          <div className="mode-toolbar">
            <div className="segmented" role="tablist" aria-label="Code mode">
              {modes.map((item) => (
                <button
                  key={item.id}
                  title={"title" in item ? item.title : undefined}
                  role="tab"
                  aria-selected={state.mode === item.id}
                  onClick={() => state.set({ mode: item.id })}
                >
                  {"icon" in item && <item.icon size={12} />}{" "}
                  {"label" in item ? item.label : item.id}
                </button>
              ))}
            </div>
            <span className="muted">{hint()}</span>
          </div>
          <PatchedNotice address={fn.address} />
          <ExampleValues />
        </>
      )}
      {body()}
      <Footer kind={kind} fn={fn} />
    </div>
  );
}

/** The inputs behind the values drawn next to the code. */
function ExampleValues() {
  const preview = useWorkspace((s) => s.preview);
  const set = useWorkspace((s) => s.set);
  if (!preview) return null;
  return (
    <div className="sample-strip" role="status">
      <Pin size={13} />
      <span title="Values calculated for one set of inputs. No program was run.">
        Example
      </span>
      <code title={preview.summary}>{preview.summary}</code>
      <button
        className="icon-button"
        aria-label="Clear example values"
        title="Clear example values"
        onClick={() => set({ preview: null })}
      >
        <X size={14} />
      </button>
    </div>
  );
}

function Footer({ kind, fn }: { kind: Kind; fn: FunctionDetail }) {
  const patched = usePatchedCode(kind === "assembly" ? fn.address : null);
  const summary = () => {
    if (kind === "pcode") return `${fn.operations.length} operations`;
    if (kind === "assembly") {
      const changed = patched?.flatMap((group) => group.replaces).length;
      return `${fn.instructions.length} instructions${changed ? ` · ${changed} changed by you` : ""}`;
    }
    const signature = fn.pseudocode
      .split(/\r?\n/)
      .find((line) => line.includes(fn.name + "("));
    return signature?.trim() || fn.name;
  };
  return (
    <div className="panel-foot">
      <span>{summary()}</span>
      <span>{fn.source.split(" / ")[0]}</span>
    </div>
  );
}
