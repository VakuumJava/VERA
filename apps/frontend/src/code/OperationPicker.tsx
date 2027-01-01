import { memo, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { Operation } from "../lib/types";

const pageSize = 180;
function label(op: Operation) {
  return (
    op.opcode + (op.callee ? " " + op.callee.name : "") + " · " + op.address
  );
}

// A native select with several thousand options stalls the entire webview on
// each click. Keep the exact selected id visible while paging/filtering results.
export const OperationPicker = memo(function OperationPicker({
  operations,
  disabled,
}: {
  operations: Operation[];
  disabled: boolean;
}) {
  const selected = useWorkspace((s) => s.selectedOp);
  const set = useWorkspace((s) => s.set);
  const [filter, changeFilter] = useState("");
  const [page, goTo] = useState(0);
  const large = operations.length > pageSize;
  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q
      ? operations.filter((op) => label(op).toLowerCase().includes(q))
      : operations;
  }, [operations, filter]);
  const start = page * pageSize;
  const shown = matches.slice(start, start + pageSize);
  const pinned =
    selected && !shown.some((x) => x.id === selected)
      ? operations.find((op) => op.id === selected)
      : undefined;
  return (
    <div className="operation-picker">
      {large && (
        <label className="search-field">
          <Search size={14} />
          <input
            type="search"
            value={filter}
            aria-label="Filter operations"
            disabled={disabled}
            placeholder="Opcode, name or address"
            onChange={(e) => {
              changeFilter(e.currentTarget.value);
              goTo(0);
            }}
          />
        </label>
      )}
      <label className="field-label">
        Target operation
        <select
          value={selected || ""}
          disabled={disabled}
          onChange={(e) => {
            const op = operations.find((o) => o.id === e.currentTarget.value);
            set({
              selectedOp: op?.id ?? null,
              inspection: null,
              ...(op ? { address: op.address } : {}),
            });
          }}
        >
          <option value="">Select an operation…</option>
          {pinned && (
            <option value={pinned.id}>Current · {label(pinned)}</option>
          )}
          {shown.map((o) => (
            <option key={o.id} value={o.id}>
              {label(o)}
            </option>
          ))}
        </select>
      </label>
      {large && (
        <div className="picker-pages">
          <button
            className="icon-button"
            aria-label="Previous operations"
            disabled={disabled || !page}
            onClick={() => goTo(page - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span role="status">
            {matches.length
              ? `${start + 1}–${start + shown.length} of ${matches.length}`
              : "No matching operations"}
          </span>
          <button
            className="icon-button"
            aria-label="Next operations"
            disabled={disabled || start + pageSize >= matches.length}
            onClick={() => goTo(page + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  );
});
