import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Repeat2 } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail } from "../lib/types";
import { tokenAt, lineForAddress, functionValues } from "../values/values";
import { useAppearance } from "../lib/appearance";
import { hasArrayChecks, selectedWidth, toReit } from "../lib/solver";
import { dialogOpen } from "../lib/shortcuts";
import { Editor, monaco } from "./monaco";
import { isRelated, inspectToken } from "./reader";

export default function RawEditor({ fn }: { fn: FunctionDetail }) {
  const state = useWorkspace();
  const codeSize = useAppearance((s) => s.codeSize);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorations = useRef<monaco.editor.IEditorDecorationsCollection | null>(
    null,
  );
  const currentFunction = useRef(fn);
  currentFunction.current = fn;
  const [mounted, setMounted] = useState(0);
  const [selected, setSelected] = useState(false);
  function transfer() {
    const instance = editor.current;
    const model = instance?.getModel();
    const range = instance?.getSelection();
    const current = currentFunction.current;
    const workspace = useWorkspace.getState();
    if (!instance || !model || !range || range.isEmpty() || !workspace.binaryId)
      return;
    if (instance.getSelections()?.length !== 1) {
      workspace.set({ notice: "Select one continuous range for REIT." });
      return;
    }
    if (model.getValueLengthInRange(range) > 8192) {
      workspace.set({ notice: "Select up to 8,192 characters for REIT." });
      return;
    }
    const source = model.getValueInRange(range).trimEnd();
    if (!source.trim()) return;
    const width = selectedWidth(
      current.line_map,
      range,
      functionValues(current).nodes,
    );
    toReit(
      { source, startLine: range.startLineNumber },
      current.name + " · RAW",
      {
        language: "c",
        width: width ?? 32,
        listing: {
          pane: "decompiler",
          binaryId: workspace.binaryId,
          functionAddress: current.address,
          range: {
            startLineNumber: range.startLineNumber,
            startColumn: range.startColumn,
            endLineNumber: range.endLineNumber,
            endColumn: range.endColumn,
          },
        },
      },
    );
  }
  useEffect(() => {
    const requested = state.paneRequest?.rawSelection;
    if (requested && editor.current?.getModel()) {
      editor.current.setSelection(requested);
      editor.current.revealRangeInCenterIfOutsideViewport(requested);
      editor.current.focus();
    }
  }, [mounted, state.paneRequest]);
  useLayoutEffect(() => {
    if (!selected) return;
    // On WebKit the restored range can be visible before the WebView hands
    // focus back to Monaco. Never take the shortcut from an unrelated field.
    const sendSelection = (event: KeyboardEvent) => {
      if (
        event.key !== "Enter" ||
        !event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.isComposing ||
        event.repeat ||
        dialogOpen()
      )
        return;
      const host = editor.current?.getDomNode();
      if (
        !host ||
        !host.getClientRects().length ||
        getComputedStyle(host).visibility !== "visible"
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        !host.contains(target) &&
        target.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      transfer();
    };
    window.addEventListener("keydown", sendSelection, true);
    return () => window.removeEventListener("keydown", sendSelection, true);
  }, [selected]);
  useEffect(() => {
    if (!editor.current?.getModel()) return;
    const line =
      state.paneRequest?.line ??
      state.inspection?.token?.line ??
      lineForAddress(fn, state.address, state.selectedOp);
    const decorationsList: monaco.editor.IModelDeltaDecoration[] = [];
    if (line) {
      decorationsList.push({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: "selected-code-line",
          glyphMarginClassName: "selected-code-glyph",
        },
      });
      editor.current.revealLineInCenterIfOutsideViewport(line);
    }
    for (const t of fn.line_map) {
      if (t.kind !== "variable" && !t.value_id) continue;
      const example =
        t.value_id && !fn.values[t.value_id]?.value
          ? state.preview?.values.get(t.value_id)
          : undefined;
      decorationsList.push({
        range: new monaco.Range(t.line, t.column, t.line, t.end_column),
        options: {
          hoverMessage: example
            ? { value: "Calculated example · " + example }
            : undefined,
          inlineClassName: isRelated(t, state.inspection)
            ? "raw-inspectable code-related"
            : "raw-inspectable",
        },
      });
    }
    decorations.current?.set(decorationsList);
  }, [
    mounted,
    fn,
    state.address,
    state.selectedOp,
    state.inspection,
    state.preview,
    state.paneRequest,
  ]);
  return (
    <>
      <div className="monaco-container">
        <Editor
          theme="vera"
          language="cpp"
          value={fn.pseudocode}
          options={{
            readOnly: true,
            fontFamily: "JetBrains Mono, monospace",
            fontSize: codeSize,
            lineHeight: Math.round(codeSize * 1.85),
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            padding: { top: 16 },
            automaticLayout: true,
            renderLineHighlight: "all",
            glyphMargin: true,
            wordWrap: "off",
            overviewRulerLanes: 0,
            stickyScroll: { enabled: false },
            unicodeHighlight: { ambiguousCharacters: false },
            accessibilitySupport: "on",
          }}
          onMount={(instance) => {
            editor.current = instance;
            decorations.current = instance.createDecorationsCollection([]);
            setMounted((n) => n + 1);
            const select = (position: monaco.IPosition | null) => {
              const current = currentFunction.current;
              if (!position) return;
              const token = tokenAt(
                current.line_map,
                position.lineNumber,
                position.column,
              );
              if (token) inspectToken(current, token);
            };
            instance.onMouseUp((event) => {
              if (
                event.target.type ===
                  monaco.editor.MouseTargetType.CONTENT_TEXT &&
                instance.getSelection()?.isEmpty()
              )
                select(event.target.position);
            });
            instance.addCommand(
              monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
              () => select(instance.getPosition()),
            );
            instance.onDidChangeCursorSelection(
              ({ selection, secondarySelections }) => {
                setSelected(
                  !selection.isEmpty() && secondarySelections.length === 0,
                );
              },
            );
            instance.onDidDispose(() => {
              if (editor.current === instance) {
                editor.current = null;
                decorations.current = null;
              }
            });
          }}
        />
      </div>
      <div className="raw-transfer">
        <span>
          {fn.pseudocode.length <= 8192 && hasArrayChecks(fn.pseudocode)
            ? "Select a condition or map the full function"
            : selected
              ? "Review the word width in REIT"
              : "Select arithmetic to invert"}
        </span>
        <button
          className="listing-reit"
          disabled={!selected}
          aria-label="Send RAW selection to REIT"
          title="Invert selection in REIT (Ctrl+Shift+Enter)"
          onClick={transfer}
        >
          <Repeat2 size={14} /> REIT <kbd>Ctrl ⇧ ↵</kbd>
        </button>
      </div>
    </>
  );
}
