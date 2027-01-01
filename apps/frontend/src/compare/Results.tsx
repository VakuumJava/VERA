import { useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Empty } from "../ui/Common";
import { type Comparison, type Kind, type Match, kinds } from "./types";
import { Diff } from "./Diff";

/** Pairs of functions, the most changed first. */
export function Results({
  data,
  left,
  right,
}: {
  data: Comparison;
  left: string;
  right: string;
}) {
  const [kind, setKind] = useState<Kind>(
    kinds.find((k) => data.counts[k]) ?? "changed",
  );
  const [filter, setFilter] = useState("");
  const rows = useMemo(
    () =>
      data.rows
        .filter(
          (r) =>
            r.status === kind &&
            `${r.left?.name} ${r.right?.name} ${r.left?.address} ${r.right?.address}`
              .toLowerCase()
              .includes(filter.trim().toLowerCase()),
        )
        .sort((a, b) => (a.similarity ?? 2) - (b.similarity ?? 2)),
    [data, kind, filter],
  );
  const [selected, select] = useState<Match | null>(null);
  const active = selected && rows.includes(selected) ? selected : rows[0];
  const list = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => 54,
    overscan: 8,
  });
  return (
    <div className="compare-body">
      <div className="compare-side">
        <div className="compare-kinds" role="tablist" aria-label="Difference">
          {kinds.map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              data-kind={k}
              onClick={() => setKind(k)}
            >
              <strong>{data.counts[k] ?? 0}</strong>
              {k}
            </button>
          ))}
        </div>
        <label className="compare-filter">
          <Search size={13} />
          <input
            aria-label="Filter compared functions"
            placeholder="Filter functions"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="scroll-pane compare-list" ref={list}>
          <div style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((item) => {
              const row = rows[item.index];
              const side = row.left ?? row.right!;
              return (
                <button
                  key={`${row.left?.address}:${row.right?.address}`}
                  className="compare-row"
                  aria-current={row === active || undefined}
                  style={{ transform: `translateY(${item.start}px)` }}
                  onClick={() => select(row)}
                >
                  <strong>{side.name}</strong>
                  <span>
                    <code>{side.address}</code>
                    {row.left && row.right && (
                      <>
                        {" → "}
                        <code>{row.right.address}</code>
                      </>
                    )}
                    {row.ambiguous && (
                      <em title="More than one function fits equally well">
                        uncertain
                      </em>
                    )}
                  </span>
                  {row.similarity !== null && row.status === "changed" && (
                    <i
                      title={`${Math.round(row.similarity * 100)}% similar by shared instruction triplets`}
                      style={{ "--weight": row.similarity } as never}
                    />
                  )}
                </button>
              );
            })}
          </div>
          {!rows.length && (
            <p className="muted compare-none">
              {filter ? "No matching function." : `Nothing ${kind}.`}
            </p>
          )}
        </div>
        {data.limits.map((limit) => (
          <p className="space-note" key={limit}>
            {limit}
          </p>
        ))}
      </div>
      {active ? (
        <Diff
          key={`${active.left?.address}:${active.right?.address}`}
          match={active}
          left={left}
          right={right}
        />
      ) : (
        <Empty title={`No ${kind} functions`}>
          Choose another group on the left.
        </Empty>
      )}
    </div>
  );
}
