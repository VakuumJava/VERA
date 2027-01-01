import { Copy, Download, FileCode2 } from "lucide-react";
import type { Draft, Language } from "../lib/solver";
import { Modal } from "../ui/Common";
import { copyText } from "../lib/clipboard";
import { download } from "../lib/api";
import { helpers } from "./helpers";
import { languages, pythonRecipes, sample } from "./examples";

const subjects: Record<string, string> = {
  "bytes.py": "Bytes and byte order",
  "word_z3.py": "An 8-bit Z3 equation",
  "known_key.py": "XOR and AES-GCM",
};

/** Imports, examples and the bundled helper of one language. */
export function Library({
  language,
  close,
  add,
}: {
  language: Language;
  close: () => void;
  add: (file: Draft) => void;
}) {
  const info = languages[language];
  const helper = helpers[language];
  return (
    <Modal
      open
      title={info.name + " libraries"}
      description={info.description}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <div className="solver-library">
        <h3>Copy an import</h3>
        {info.libraries.map((line) => (
          <button
            key={line}
            title="Copy import"
            onClick={() => void copyText(line, "Import")}
          >
            <code>{line}</code>
            <Copy size={14} />
          </button>
        ))}
        <h3>Open an example in a new tab</h3>
        {[
          sample(language),
          ...(language === "python" ? pythonRecipes : []),
        ].map((file) => (
          <button
            key={file.name}
            onClick={() => {
              add(file);
              close();
            }}
          >
            <FileCode2 size={15} />
            <code>{file.name}</code>
            <span>{subjects[file.name] ?? "8-bit arithmetic"}</span>
          </button>
        ))}
        {helper && (
          <button
            onClick={() => download(helper.name, helper.source)}
            title="Save the bundled helper next to your source for use outside VERA"
          >
            <Download size={15} />
            <code>{helper.name}</code>
            <span>Save local helper</span>
          </button>
        )}
        <p>
          Use trusted code. Each run gets a fresh working directory without
          network access or project files. Save any draft you want to keep
          before closing VERA.
        </p>
      </div>
    </Modal>
  );
}
