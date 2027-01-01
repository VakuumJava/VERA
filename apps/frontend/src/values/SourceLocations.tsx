import { useMemo } from "react";
import { ArrowUpRight } from "lucide-react";
import type { CodeToken, FunctionDetail } from "../lib/types";
import { declarationValue } from "../code/reader";
import { useWorkspace } from "../lib/store";

/** The places in the code that name this variable. */
export function SourceLocations({
  fn,
  symbolId,
  selected,
}: {
  fn: FunctionDetail;
  symbolId: string;
  selected?: CodeToken;
}) {
  const set = useWorkspace((s) => s.set);
  const mode = useWorkspace((s) => s.mode);
  const list = useMemo(
    () =>
      fn.line_map.filter(
        (t) =>
          t.symbol_id === symbolId &&
          t.kind === "variable" &&
          (t.role === "declaration" || t.role === "write"),
      ),
    [fn, symbolId],
  );
  const lines = useMemo(() => fn.pseudocode.split(/\r?\n/), [fn]);
  if (!list.length) return null;
  const important = list.filter(
    (t) =>
      t.role === "declaration" ||
      (selected?.value_id && t.value_id === selected.value_id),
  );
  const others = list.filter(
    (t) =>
      t.role === "write" &&
      (!selected?.value_id || t.value_id !== selected.value_id),
  );
  const row = (t: CodeToken) => {
    const picked = selected?.line === t.line && t.column === selected.column;
    const source = lines[t.line - 1]?.trim();
    return (
      <button
        key={t.line + "-" + t.column}
        className="source-position"
        aria-current={picked ? "location" : undefined}
        title={source}
        onClick={() => {
          set({
            address: t.address,
            selectedOp: t.operation_id,
            inspection: {
              token: t,
              valueId: t.value_id ?? declarationValue(fn, t),
            },
            inspectorTab: "value",
            mode: mode === "RAW" ? "RAW" : "READ",
            mobilePane: "code",
            paneRequest: { pane: "decompiler", line: t.line },
          });
        }}
      >
        <span className="location-pin" />
        <span>
          <span>
            {t.role === "declaration" ? "Declared" : "Assigned"} · line {t.line}
          </span>
          <code>{source}</code>
        </span>
        <ArrowUpRight size={14} />
      </button>
    );
  };
  return (
    <section className="source-locations">
      <h4>Source in {fn.name}</h4>
      {important.map(row)}
      {others.length <= 3 ? (
        others.map(row)
      ) : (
        <details>
          <summary>{others.length} other writes</summary>
          {others.slice(0, 48).map(row)}
          {others.length > 48 && <p>Showing the first 48 writes.</p>}
        </details>
      )}
    </section>
  );
}
