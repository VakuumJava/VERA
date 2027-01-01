import { ArrowUpRight, Box as Cube, ChevronRight } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { FunctionInfo } from "../lib/types";

/** The focused function and how the program gets to it. */
export function CallStrip({
  fn,
  path,
  nameOf,
  setFocus,
}: {
  fn: FunctionInfo;
  /** Direct calls from the program entry, or null when there are none. */
  path: string[] | null;
  nameOf: (id: string) => string;
  setFocus: (id: string) => void;
}) {
  const navigate = useWorkspace((s) => s.navigate);
  return (
    <div className="graph-strip">
      <div>
        <strong>{fn.name}</strong>
        {fn.signature && fn.signature !== fn.name && (
          <code title={fn.signature}>{fn.signature}</code>
        )}
      </div>
      {!path ? (
        <span
          className="muted"
          title="Indirect calls are not part of this graph"
        >
          No direct call path from the entry
        </span>
      ) : path.length === 1 ? (
        <span className="muted">Program entry</span>
      ) : (
        <ol aria-label="Shortest call path from the program entry">
          {path.map((id, i) => (
            <li key={id}>
              {i > 0 && <ChevronRight size={12} />}
              <button
                className="text-link"
                onClick={() => setFocus(id)}
                disabled={id === fn.address}
              >
                {nameOf(id)}
              </button>
            </li>
          ))}
        </ol>
      )}
      <button
        title="Show this function in the 3D call space"
        onClick={() =>
          useWorkspace.setState({
            space: { mode: "calls", focus: fn.address },
            paneRequest: { pane: "space" },
          })
        }
      >
        <Cube size={14} /> 3D
      </button>
      <button
        className="primary"
        disabled={fn.external}
        onClick={() => navigate(fn.address)}
      >
        Open <ArrowUpRight size={14} />
      </button>
    </div>
  );
}
