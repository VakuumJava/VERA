import { useEffect, useRef } from "react";
import { ChevronDown, FileCode2, LoaderCircle, Plus, X } from "lucide-react";
import type { Language } from "../lib/solver";
import type { Catalog, Document } from "./runner";
import { languageIds, languages } from "./examples";

/** The open files, a button for a new one, and the language picker. */
export function Tabs({
  files,
  file,
  running,
  catalog,
  visible,
  select,
  close,
  add,
  pickLanguage,
}: {
  files: Document[];
  file: Document;
  running: number | null;
  catalog: Catalog | null;
  visible: boolean;
  select: (id: number) => void;
  close: (doc: Document) => void;
  add: () => void;
  pickLanguage: (language: Language) => void;
}) {
  const active = useRef<HTMLDivElement>(null);
  const runtime = catalog?.runtimes.find((r) => r.language === file.language);

  // Keeps the current tab in sight without scrolling the page itself.
  useEffect(() => {
    const tab = active.current;
    const row = tab?.parentElement;
    if (!visible || !tab || !row) return;
    const scroll = () => {
      const list = row.getBoundingClientRect(),
        bounds = tab.getBoundingClientRect();
      if (bounds.left < list.left) row.scrollLeft -= list.left - bounds.left;
      else if (bounds.right > list.right)
        row.scrollLeft += bounds.right - list.right;
    };
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(row);
    return () => observer.disconnect();
  }, [visible, file.id]);

  return (
    <header className="solver-pane-head solver-docs">
      {files.length > 1 && (
        <label className="solver-tab-list" title="Switch open tab">
          <ChevronDown size={15} />
          <select
            aria-label="Switch open tab"
            value={file.id}
            onChange={(event) => select(Number(event.target.value))}
          >
            {files.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
                {doc.dirty ? " · edited" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="solver-tabs">
        {files.map((doc) => (
          <div
            className={"solver-tab" + (file.id === doc.id ? " chosen" : "")}
            key={doc.id}
            ref={doc.id === file.id ? active : undefined}
          >
            <button
              onClick={() => select(doc.id)}
              title={doc.name + (doc.dirty ? " · edited" : "")}
              aria-pressed={file.id === doc.id}
            >
              {running === doc.id ? (
                <LoaderCircle size={13} className="spin" />
              ) : (
                <FileCode2 size={14} />
              )}
              <span>{doc.name}</span>
              {doc.dirty && <i aria-label="Edited" />}
            </button>
            <button
              className="icon-button"
              title="Close tab"
              aria-label={"Close " + doc.name}
              disabled={running === doc.id}
              onClick={() => close(doc)}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      <button
        className="icon-button"
        title="New blank tab"
        aria-label="New solver tab"
        onClick={add}
      >
        <Plus size={16} />
      </button>
      <span className="spacer" />
      <label
        className="solver-picker solver-lang"
        title={runtime?.version || "Choose language"}
      >
        <i data-ready={runtime?.ready} />
        {languages[file.language].name}
        <ChevronDown size={13} />
        <select
          aria-label="Solver language"
          value={file.language}
          onChange={(e) => pickLanguage(e.target.value as Language)}
        >
          {languageIds.map((lang) => (
            <option key={lang} value={lang}>
              {languages[lang].name}
              {catalog?.runtimes.find((item) => item.language === lang)
                ?.ready === false
                ? " · unavailable"
                : ""}
            </option>
          ))}
        </select>
      </label>
    </header>
  );
}
