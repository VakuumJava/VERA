import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { FunctionInfo } from "../lib/types";
import type { Direction } from "./cfg";

export interface CallScope {
  direction: Direction;
  /** null leaves the choice to the size of the neighbourhood. */
  depth: number | null;
  imports: boolean;
}

/** Which part of the call graph is on screen. */
export function CallBar({
  nodes,
  scope,
  depth,
  setScope,
  setFocus,
  children,
}: {
  nodes: Map<string, FunctionInfo>;
  scope: CallScope;
  depth: number;
  setScope: (scope: CallScope) => void;
  setFocus: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="graph-bar">
      <FocusSearch nodes={nodes} setFocus={setFocus} />
      <div className="segmented" role="group" aria-label="Call direction">
        {(["callers", "both", "callees"] as const).map((direction) => (
          <button
            key={direction}
            aria-pressed={scope.direction === direction}
            onClick={() => setScope({ ...scope, direction })}
          >
            {direction[0].toUpperCase() + direction.slice(1)}
          </button>
        ))}
      </div>
      <div className="segmented" role="group" aria-label="Call depth">
        {[1, 2, 3, 5].map((value) => (
          <button
            key={value}
            aria-pressed={depth === value}
            title={`${value} ${value === 1 ? "call" : "calls"} away`}
            onClick={() => setScope({ ...scope, depth: value })}
          >
            {value}
          </button>
        ))}
      </div>
      <button
        className="graph-toggle"
        aria-pressed={scope.imports}
        onClick={() => setScope({ ...scope, imports: !scope.imports })}
      >
        Imports
      </button>
      <span className="graph-extra">{children}</span>
    </div>
  );
}

function FocusSearch({
  nodes,
  setFocus,
}: {
  nodes: Map<string, FunctionInfo>;
  setFocus: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const hits = useMemo(() => {
    if (!search) return [];
    return [...nodes.values()]
      .filter((n) => `${n.name} ${n.address}`.toLowerCase().includes(search))
      .slice(0, 8);
  }, [nodes, search]);
  const pick = (hit?: FunctionInfo) => {
    if (hit) setFocus(hit.address);
    setQuery("");
  };
  return (
    <form
      className="graph-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        pick(hits[0]);
      }}
    >
      <Search size={13} />
      <input
        aria-label="Focus a function in the call graph"
        placeholder="Focus a function"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !query) return;
          e.stopPropagation();
          setQuery("");
        }}
      />
      {hits.length > 0 && (
        <div className="graph-hits">
          {hits.map((hit) => (
            <button type="button" key={hit.address} onClick={() => pick(hit)}>
              <span>{hit.name}</span>
              <code>{hit.address}</code>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
