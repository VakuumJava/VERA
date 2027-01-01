import type { Operation, Slice } from "../lib/types";
import { useWorkspace } from "../lib/store";
import { OperationRows } from "./OperationRows";

export function SliceResults({
  slice,
  onSelect,
  selected,
}: {
  slice: Slice;
  onSelect: (op: Operation) => void;
  selected: string | null;
}) {
  const navigate = useWorkspace((s) => s.navigate);
  if (!slice.functions)
    return (
      <OperationRows
        operations={slice.operations}
        onSelect={onSelect}
        selected={selected}
      />
    );
  return (
    <div className="slice-contexts">
      {slice.functions.map((fn) => (
        <details
          className="slice-context"
          key={fn.context_id}
          open={fn.included <= 12 || slice.functions?.length === 1}
        >
          <summary>
            <strong className="mono">{fn.name}</strong>
            <span>
              {fn.included} / {fn.total} nodes
            </span>
          </summary>
          <div className="slice-context-meta">
            <button
              className="text-link mono"
              onClick={() => {
                navigate(fn.address);
                useWorkspace.getState().set({ mode: "RAW" });
              }}
            >
              Open {fn.address}
            </button>
            <span>
              {fn.call_site
                ? `${fn.caller_name} → ${fn.call_site}`
                : "Selected function"}
            </span>
            <span>Memory: {fn.memory_effects}</span>
          </div>
          <OperationRows
            operations={slice.operations.filter(
              (o) => o.context_id === fn.context_id,
            )}
            onSelect={onSelect}
            selected={selected}
          />
        </details>
      ))}
      {!!slice.boundaries?.length && (
        <section
          className="slice-boundaries"
          aria-label="Unresolved call boundaries"
        >
          <h3>Unresolved boundaries · {slice.boundaries.length}</h3>
          <p>These calls remain possible dependencies.</p>
          {slice.boundaries.map((boundary) => (
            <div key={boundary.operation_id}>
              <strong className="mono">{boundary.callee}</strong>
              <span className="mono">
                {boundary.function_name} · {boundary.address}
              </span>
              <p>{boundary.reason}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
