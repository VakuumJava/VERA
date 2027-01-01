import { useMemo, useState } from "react";
import { ArrowRight, Code2 } from "lucide-react";
import type { FunctionDetail } from "../lib/types";
import { inspectToken, useNames, variableRows } from "../code/reader";
import { statusNames } from "./statusNames";

/** Every named variable of the function, shown while nothing is selected. */
export function Variables({
  fn,
  binaryId,
  onCode,
}: {
  fn: FunctionDetail;
  binaryId: string;
  onCode: () => void;
}) {
  const names = useNames((s) => s.names);
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(60);
  const variables = useMemo(
    () => variableRows(fn, binaryId, names),
    [fn, binaryId, names],
  );
  const filtered = variables.filter((v) =>
    [v.label, v.token.text, v.token.data_type ?? ""].some((s) =>
      s.toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  return (
    <div className="value-inspector">
      <section>
        <h4>
          Variables{" "}
          <span>
            {filtered.length} / {variables.length}
          </span>
        </h4>
        <input
          type="search"
          placeholder="Name or type…"
          aria-label="Filter variables"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setCount(60);
          }}
        />
        {filtered.slice(0, count).map((v) => {
          const id = v.values.size === 1 ? Array.from(v.values)[0] : undefined;
          const fact = id ? fn.values[id] : null;
          return (
            <button
              className="value-binding"
              key={v.token.symbol_id}
              onClick={() => inspectToken(fn, v.token)}
            >
              <span>
                <code>{v.label}</code>
                <small>{v.token.data_type}</small>
              </span>
              <span>
                {fact?.value ? (
                  <code>{fact.value}</code>
                ) : fact ? (
                  statusNames[fact.status]
                ) : v.values.size > 1 ? (
                  v.values.size + " SSA values"
                ) : (
                  "Declaration"
                )}
                <ArrowRight size={13} />
              </span>
            </button>
          );
        })}
        {!variables.length ? (
          <p>
            No named variables were mapped. Choose a number or a P-code result.
          </p>
        ) : !filtered.length ? (
          <p>No matching variables.</p>
        ) : null}
        {filtered.length > count && (
          <button className="text-link" onClick={() => setCount(count + 60)}>
            Show more
          </button>
        )}
      </section>
      <section>
        <button onClick={onCode}>
          <Code2 size={14} />
          Open code
        </button>
      </section>
    </div>
  );
}
