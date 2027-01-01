import { useRef, useState } from "react";
import { download } from "../lib/api";
import type { Draft, Language } from "../lib/solver";
import { languageIds, languages, limit, sample } from "./examples";
import type { Document } from "./runner";

const create = (file: Draft, id: number): Document => ({
  ...file,
  id,
  rev: 0,
  dirty: false,
  savedSource: file.source,
});

/** "bytes.py" becomes "bytes-2.py" while the first one is open. */
function freeName(name: string, taken: Document[]) {
  const dot = name.lastIndexOf(".");
  let result = name;
  for (let n = 2; taken.some((other) => other.name === result); n++)
    result = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
  return result;
}

function change(doc: Document, fields: Partial<Draft>): Document {
  const inputs = "stdin" in fields || "source" in fields;
  return {
    ...doc,
    ...(inputs ? { referenceOrigin: undefined } : {}),
    ...fields,
    dirty:
      fields.source === undefined
        ? doc.dirty
        : fields.source !== doc.savedSource,
    // Output that belongs to an older revision is marked as such.
    rev: doc.rev + (inputs || "key" in fields ? 1 : 0),
  };
}

/** Reads a source file the user picked. Throws the text to show. */
export async function readSource(file: File): Promise<Draft> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const language =
    languageIds.find((id) => languages[id].ext === extension) ??
    (extension === "cc" || extension === "cxx" ? "cpp" : undefined);
  if (!language || file.size > limit)
    throw new Error("Choose a supported source file up to 128 KiB.");
  const text = await file
    .arrayBuffer()
    .then((data) => new TextDecoder("utf-8", { fatal: true }).decode(data))
    .catch(() => null);
  if (text === null || text.includes("\0"))
    throw new Error("Cannot read this file as UTF-8 source text.");
  return {
    language,
    source: text.replace(/\r\n?/g, "\n"),
    name: file.name,
    stdin: "",
  };
}

/** The open tabs. They live as long as the window and are never empty. */
export function useDocuments(selected: () => void) {
  const [files, setFiles] = useState(() => [create(sample("python"), 1)]);
  const [current, setCurrent] = useState(1);
  const nextId = useRef(1);
  const file = files.find((f) => f.id === current) ?? files[0];

  const select = (id: number) => {
    setCurrent(id);
    selected();
  };
  const add = (value: Draft) => {
    const doc = create(value, ++nextId.current);
    setFiles((old) => [...old, { ...doc, name: freeName(doc.name, old) }]);
    select(doc.id);
  };

  return {
    files,
    file,
    select,
    add,
    update: (fields: Partial<Draft>) =>
      setFiles((old) =>
        old.map((doc) => (doc.id === file.id ? change(doc, fields) : doc)),
      ),
    remove: (id: number) => {
      const remaining = files.filter((f) => f.id !== id);
      if (!remaining.length)
        remaining.push(create(sample(file.language, true), ++nextId.current));
      setFiles(remaining);
      if (current === id) select(remaining.at(-1)!.id);
    },
    /** Goes to a tab with this language, or opens its example. */
    pickLanguage: (language: Language) => {
      const match = files.find((f) => f.language === language);
      if (match) select(match.id);
      else add(sample(language));
    },
    /** Saves a copy. The dialog may outlive the tab or a later edit. */
    save: (doc: Document, done?: () => void) =>
      download(doc.name, doc.source, "text/plain", () => {
        setFiles((existing) =>
          existing.map((item) =>
            item.id === doc.id
              ? {
                  ...item,
                  savedSource: doc.source,
                  dirty: item.source !== doc.source,
                }
              : item,
          ),
        );
        done?.();
      }),
  };
}
