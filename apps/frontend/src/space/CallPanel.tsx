import type { ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Home,
  RotateCcw,
  Waypoints,
} from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { Address } from "../lib/types";
import type { CallModel } from "./callModel";
import type { SpaceNode } from "./layout";

interface Handlers {
  setFocus: (id: string) => void;
  setHover: (index: number | null) => void;
  showAll: () => void;
  showApart: (show: boolean) => void;
}

/** The facts of the 3D view as text, so it works without a pointer. */
export function CallPanel({
  model,
  shown,
  ...on
}: { model: CallModel; shown?: SpaceNode } & Handlers) {
  return (
    <aside className="space-panel" aria-label="Call relationships">
      {shown ? (
        <Selected model={model} node={shown} {...on} />
      ) : (
        <Summary model={model} {...on} />
      )}
    </aside>
  );
}

function Selected({
  model,
  node,
  ...on
}: { model: CallModel; node: SpaceNode } & Handlers) {
  const navigate = useWorkspace((s) => s.navigate);
  const { id, fn, layer, reached } = node;
  const place = () => {
    if (id === model.root) return "Program entry";
    if (!reached) return "No direct call path from the entry";
    return `${layer} ${layer === 1 ? "call" : "calls"} from the entry`;
  };
  return (
    <>
      <header>
        <h2>{fn.name}</h2>
        <p>
          <code>{id}</code>
          {place()}
        </p>
        <div className="space-actions">
          <button
            className="primary"
            disabled={fn.external}
            onClick={() => navigate(id)}
          >
            Open <ArrowUpRight size={14} />
          </button>
          <button onClick={on.showAll}>
            <RotateCcw size={14} /> Show all
          </button>
        </div>
      </header>
      <FunctionList
        title="Callers"
        icon={<ArrowDownLeft size={14} />}
        ids={model.callers(id)}
        model={model}
        {...on}
      />
      <FunctionList
        title="Callees"
        icon={<ArrowUpRight size={14} />}
        ids={model.callees(id)}
        model={model}
        {...on}
      />
    </>
  );
}

function Summary({ model, ...on }: { model: CallModel } & Handlers) {
  const { root, counts, folded, busiest } = model;
  return (
    <>
      <header>
        <h2>Call space</h2>
        <p>
          Height is the number of direct calls from the entry. Size follows code
          size.
        </p>
        <div className="space-actions">
          {root && (
            <button className="primary" onClick={() => on.setFocus(root)}>
              <Home size={14} /> Start at the entry
            </button>
          )}
          <button aria-label="Reset the camera" onClick={on.showAll}>
            <RotateCcw size={14} />
          </button>
        </div>
      </header>
      <ul className="space-key">
        <li data-tone="reached">
          Reached from the entry <b>{counts.reached}</b>
        </li>
        <li data-tone="apart">
          No direct path
          {counts.reached > 1 && counts.apart > 0 && (
            <button className="text-link" onClick={() => on.showApart(folded)}>
              {folded ? "Show" : "Hide"}
            </button>
          )}
          <b>{counts.apart}</b>
        </li>
        <li data-tone="external">
          Imported <b>{counts.external}</b>
        </li>
      </ul>
      <FunctionList
        title="Most connected"
        icon={<Waypoints size={14} />}
        ids={busiest.slice(0, 8).map((n) => n.id)}
        model={model}
        {...on}
      />
      <p className="space-note">
        Calls through a pointer are not in this graph, so a function without a
        path may still run.
      </p>
    </>
  );
}

function FunctionList({
  title,
  icon,
  ids,
  model: { space },
  setFocus,
  setHover,
}: {
  title: string;
  icon: ReactNode;
  ids: Address[];
  model: CallModel;
} & Handlers) {
  return (
    <section>
      <h3>
        {icon}
        {title} <span>{ids.length}</span>
      </h3>
      {ids.length ? (
        <ul>
          {ids.map((id) => {
            const index = space.index.get(id)!;
            const { fn } = space.nodes[index];
            return (
              <li key={id}>
                <button
                  onClick={() => setFocus(id)}
                  onPointerEnter={() => setHover(index)}
                  onPointerLeave={() => setHover(null)}
                >
                  <span>{fn.name}</span>
                  <small>{fn.external ? "import" : id}</small>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">None found</p>
      )}
    </section>
  );
}
