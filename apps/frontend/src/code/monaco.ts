import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution";
// Register editor services before defineTheme initializes Monaco.
import "monaco-editor/esm/vs/editor/contrib/find/browser/findController";
import "monaco-editor/esm/vs/editor/contrib/comment/browser/comment";
import "monaco-editor/esm/vs/editor/contrib/bracketMatching/browser/bracketMatching";
import "monaco-editor/esm/vs/editor/contrib/wordOperations/browser/wordOperations";
import "monaco-editor/esm/vs/editor/contrib/snippet/browser/snippetController2";
import "monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";

(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};
loader.config({ monaco });
monaco.editor.defineTheme("vera", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "8995A6" },
    { token: "keyword", foreground: "6499FF" },
    { token: "number", foreground: "D7A65C" },
    { token: "string", foreground: "8FC7A0" },
    { token: "type", foreground: "B6C7D8" },
  ],
  colors: {
    "editor.background": "#101318",
    "editor.foreground": "#E1E6EF",
    "editorLineNumber.foreground": "#8995A6",
    "editorLineNumber.activeForeground": "#A9B6C8",
    "editor.selectionBackground": "#263E64",
    "editor.lineHighlightBackground": "#171E29",
    "editorCursor.foreground": "#6499FF",
    "editorWidget.background": "#171B22",
    "editorIndentGuide.background1": "#252E3B",
  },
});

export { Editor, monaco };
