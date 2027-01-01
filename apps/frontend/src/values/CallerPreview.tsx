import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Route } from "lucide-react";
import type { CodeToken, FunctionDetail } from "../lib/types";
import { readerLines, useNames } from "../code/reader";
import { revealSourceLine } from "../code/revealSourceLine";
import { useWorkspace } from "../lib/store";

/** The lines around a call, with the passed argument marked. */
export function CallerPreview({
  caller,
  line,
  token,
  jump,
}: {
  caller: FunctionDetail;
  line: number;
  token?: CodeToken;
  jump: () => void;
}) {
  const [open, toggle] = useState(true);
  const excerpt = useRef<HTMLDivElement>(null);
  const names = useNames((s) => s.names);
  const id = useWorkspace((s) => s.binaryId);
  const lines = useMemo(() => {
    if (caller.line_map.length > 18000 || caller.pseudocode.length > 200000)
      return [];
    const all = readerLines(caller, id!, names);
    const i = all.findIndex((l) => l.line === line);
    return i < 0 ? [] : all.slice(Math.max(i - 3, 0), i + 3);
  }, [caller, line, names, id]);
  useLayoutEffect(() => {
    if (open)
      return revealSourceLine(excerpt.current, ".active", ".given-argument");
  }, [open, lines, token]);
  if (!lines.length) return null;
  return (
    <aside className="caller-preview" aria-label="Caller preview">
      <header>
        <button aria-expanded={open} onClick={() => toggle((o) => !o)}>
          <Route size={16} />
          <span>Called from</span>
          <code>{caller.annotation?.name || caller.name}</code>
          <ChevronDown size={14} />
        </button>
        <button onClick={jump}>
          Open caller <ArrowUpRight size={14} />
        </button>
      </header>
      {open && (
        <div className="caller-lines scroll-pane" ref={excerpt}>
          {lines.map((row) => (
            <div className={row.line === line ? "active" : ""} key={row.line}>
              <span>{row.line}</span>
              <code>
                {row.parts.map((p, i) =>
                  p.token ? (
                    <span
                      key={i}
                      className={
                        "code-" +
                        p.token.kind +
                        (p.token === token ? " given-argument" : "")
                      }
                    >
                      {p.text}
                    </span>
                  ) : (
                    p.text
                  ),
                )}
              </code>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
