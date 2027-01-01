import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { Translation, ValueSample } from "../lib/types";
import { listingMatches } from "./listingSearch";

export function ListingFind({
  source,
  program,
  trace,
  initialText,
  jump,
  close,
}: {
  source: string;
  program: Translation | null;
  trace: ValueSample["trace"] | null;
  initialText: string;
  jump: (valueId: string | null, line: number) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState(initialText);
  const [cursor, setCursor] = useState(0);
  const results = useMemo(
    () => listingMatches(source, query, program, trace),
    [source, query, program, trace],
  );
  const index = Math.min(cursor, results.length - 1);
  const hit = results[index];
  const input = useRef<HTMLInputElement>(null);
  function move(direction: number) {
    if (results.length)
      setCursor((index + direction + results.length) % results.length);
  }
  useEffect(() => {
    input.current?.select();
  }, []);
  useEffect(() => {
    if (hit) jump(hit.id, hit.line);
  }, [hit?.id, hit?.line]);
  return (
    <div
      className="listing-find"
      role="search"
      aria-label="Find in assembly pad"
    >
      <Search size={15} />
      <input
        ref={input}
        autoFocus
        type="search"
        maxLength={128}
        autoComplete="off"
        spellCheck={false}
        placeholder="Instruction, C name or value…"
        aria-label="Find in listing"
        value={query}
        onChange={(e) => {
          setQuery(e.currentTarget.value);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          } else if (["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            move(
              e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1,
            );
          }
        }}
      />
      <span role="status">
        {results.length
          ? index + 1 + " / " + results.length
          : query.trim()
            ? "No matches"
            : ""}
      </span>
      <button
        className="icon-button"
        disabled={!results.length}
        title="Previous match · Shift Enter"
        aria-label="Previous match"
        onClick={() => move(-1)}
      >
        <ChevronUp size={16} />
      </button>
      <button
        className="icon-button"
        disabled={!results.length}
        title="Next match · Enter"
        aria-label="Next match"
        onClick={() => move(1)}
      >
        <ChevronDown size={16} />
      </button>
      <button
        className="icon-button"
        aria-label="Close listing search"
        title="Close · Esc"
        onClick={close}
      >
        <X size={15} />
      </button>
    </div>
  );
}
