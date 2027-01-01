import { useEffect, useLayoutEffect, useRef } from "react";
import { monaco } from "../code/monaco";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution";
import "monaco-editor/esm/vs/basic-languages/rust/rust.contribution";
import "monaco-editor/esm/vs/basic-languages/java/java.contribution";
import "monaco-editor/esm/vs/basic-languages/lua/lua.contribution";
import { useAppearance } from "../lib/appearance";
import { useInitialRange, type CodeProps, type Cursor } from "./SourceBox";

interface Saved {
  model: monaco.editor.ITextModel;
  state: monaco.editor.ICodeEditorViewState | null;
}

export default function CodeEditor(props: CodeProps) {
  const container = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  current.current = props;
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<number, Saved>());
  const selected = useRef<number | null>(null);
  const size = useAppearance((s) => s.codeSize);

  useLayoutEffect(() => {
    if (!container.current) return;
    const instance = monaco.editor.create(container.current, {
      model: null,
      theme: "vera",
      fontFamily: "JetBrains Mono, monospace",
      smoothScrolling: false,
      minimap: { enabled: false },
      padding: { top: 17, bottom: 11 },
      automaticLayout: true,
      scrollBeyondLastLine: false,
      lineNumbersMinChars: 3,
      lineDecorationsWidth: 12,
      folding: false,
      overviewRulerLanes: 0,
      overviewRulerBorder: false,
      glyphMargin: false,
      stickyScroll: { enabled: false },
      renderLineHighlight: "all",
      contextmenu: false,
      links: false,
      unicodeHighlight: { ambiguousCharacters: false },
      scrollbar: {
        verticalScrollbarSize: 8,
        horizontalScrollbarSize: 8,
        useShadows: false,
      },
      wordBasedSuggestions: "currentDocument",
      suggest: { showWords: true },
      fixedOverflowWidgets: true,
      bracketPairColorization: { enabled: true },
    });
    editor.current = instance;
    const cursor = (): Cursor => {
      const pos = instance.getPosition();
      const sel = instance.getSelection();
      return {
        line: pos?.lineNumber ?? 1,
        column: pos?.column ?? 1,
        start: sel?.startLineNumber ?? 1,
        end: sel?.endLineNumber ?? 1,
        selected: !!sel && !sel.isEmpty(),
      };
    };
    instance.onDidChangeModelContent(() => {
      if (selected.current === current.current.docId)
        current.current.onChange(instance.getValue());
    });
    instance.onDidChangeCursorSelection(() =>
      current.current.onCursor?.(cursor()),
    );
    instance.onDidLayoutChange(({ width, height }) => {
      if (!current.current.onInspect || !width || !height) return;
      const range = instance.getSelection();
      if (range && !range.isEmpty())
        instance.revealRangeInCenterIfOutsideViewport(
          range,
          monaco.editor.ScrollType.Immediate,
        );
    });
    instance.onMouseUp((event) => {
      const { position } = event.target;
      if (position && instance.getSelection()?.isEmpty())
        current.current.onInspect?.(
          position.lineNumber + (current.current.startLine ?? 1) - 1,
          position.column,
        );
    });
    return () => {
      instance.dispose();
      editor.current = null;
      for (const entry of models.current.values()) entry.model.dispose();
      models.current.clear();
      selected.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    if (selected.current !== props.docId) {
      const prior =
        selected.current !== null && models.current.get(selected.current);
      if (prior) prior.state = instance.saveViewState();
      let next = models.current.get(props.docId);
      if (!next) {
        const model = monaco.editor.createModel(props.value, props.language);
        model.updateOptions({
          insertSpaces: true,
          tabSize:
            props.language === "javascript" || props.language === "lua" ? 2 : 4,
        });
        next = { model, state: null };
        models.current.set(props.docId, next);
      }
      selected.current = props.docId;
      instance.setModel(next.model);
      if (next.state) instance.restoreViewState(next.state);
    }
    const model = instance.getModel();
    if (model && model.getValue() !== props.value) model.setValue(props.value);
    if (model && model.getLanguageId() !== props.language)
      monaco.editor.setModelLanguage(model, props.language);
    for (const [id, entry] of models.current) {
      if (id !== props.docId && !props.keep?.includes(id)) {
        entry.model.dispose();
        models.current.delete(id);
      }
    }
  }, [props.docId, props.value, props.language, props.keep]);
  useLayoutEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    const start = props.startLine ?? 1;
    instance.updateOptions({
      fontSize: size,
      lineHeight: Math.round(size * 1.7),
      ariaLabel: props.label,
      wordWrap: props.wrap ? "on" : "off",
      lineNumbers: start === 1 ? "on" : (n) => String(n + start - 1),
      lineNumbersMinChars: Math.max(3, String(start + 255).length),
    });
  }, [size, props.label, props.startLine, props.wrap]);
  const handle = props.handle;
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    handle.current = {
      read: (id) => (selected.current === id ? instance.getValue() : undefined),
      selection() {
        const model = instance.getModel(),
          range = instance.getSelection();
        if (!model || !range || range.isEmpty()) return null;
        const source = model.getValueInRange(range);
        return source.trim()
          ? {
              source,
              startLine:
                range.startLineNumber + (current.current.startLine ?? 1) - 1,
            }
          : null;
      },
      reveal(line, column = 1, endLine, endColumn, focus = true) {
        const local = (n: number) =>
          Math.max(1, n - (current.current.startLine ?? 1) + 1);
        const row = local(line);
        if (focus) instance.focus();
        if (endLine && endColumn) {
          const range = new monaco.Range(
            row,
            column,
            local(endLine),
            endColumn,
          );
          instance.setSelection(range);
          instance.revealRangeInCenterIfOutsideViewport(
            range,
            monaco.editor.ScrollType.Immediate,
          );
          return;
        }
        instance.setPosition({ lineNumber: row, column });
        instance.revealLineInCenterIfOutsideViewport(row);
      },
      find() {
        void instance.getAction("actions.find")?.run();
      },
    };
    return () => {
      handle.current = null;
    };
  }, [handle]);
  useInitialRange(handle, props.initialRange);
  return <div className="solver-monaco" ref={container} />;
}
