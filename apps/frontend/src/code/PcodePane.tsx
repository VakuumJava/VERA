import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useAppearance } from "../lib/appearance";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail, Instruction, Operation } from "../lib/types";
import { Empty } from "../ui/Common";
import { useListingWindow } from "./useListingWindow";
import { OperationRow, operationText } from "./OperationRows";

type Props = { fn: FunctionDetail; onSelect: (op: Operation) => void };
type Row = Operation | Instruction;

function match(row: Row, term: string) {
  if (row.address.toLowerCase().includes(term)) return true;
  if ("pcode" in row) {
    return (
      row.text.toLowerCase().includes(term) ||
      row.pcode.some((p) => p.text.toLowerCase().includes(term))
    );
  }
  return (
    operationText(row).toLowerCase().includes(term) ||
    row.callee?.name.toLowerCase().includes(term)
  );
}

export function PcodePane({ fn, onSelect }: Props) {
  const [raw, setRaw] = useState(!fn.operations.length);
  const [filter, setFilter] = useState("");
  const source: Row[] = raw ? fn.instructions : fn.operations;
  const term = filter.trim().toLowerCase();
  const rows = useMemo(
    () => (term ? source.filter((row) => match(row, term)) : source),
    [source, term],
  );
  return (
    <>
      <div className="mode-toolbar pcode-tools">
        <div className="segmented" role="group" aria-label="P-code level">
          <button
            aria-pressed={!raw}
            onClick={() => setRaw(false)}
            title="SSA operations"
          >
            High P-code
          </button>
          <button
            aria-pressed={raw}
            onClick={() => setRaw(true)}
            title="Instruction semantics"
          >
            Raw P-code
          </button>
        </div>
        <label className="search-field">
          <Search size={15} />
          <input
            type="search"
            aria-label="Filter P-code"
            placeholder="Opcode, value or address"
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFilter("");
            }}
          />
          <span role="status">
            {term ? `${rows.length}/${source.length}` : source.length}
          </span>
        </label>
      </div>
      {rows.length ? (
        <Listing
          key={raw ? "raw" : "high"}
          fn={fn}
          raw={raw}
          rows={rows}
          onSelect={onSelect}
        />
      ) : (
        <Empty
          title={
            term
              ? "No matching rows"
              : raw
                ? "No instructions"
                : "No High P-code"
          }
          action={
            term ? (
              <button onClick={() => setFilter("")}>Clear filter</button>
            ) : undefined
          }
        >
          {term
            ? "Try another opcode, value or address."
            : "This listing is unavailable for the selected function."}
        </Empty>
      )}
    </>
  );
}

// A single instruction can produce several SSA operations. Preserve their
// identities in High, and keep address-only selections in Raw unambiguous.
function Listing({
  fn,
  onSelect,
  rows,
  raw,
}: Props & { rows: Row[]; raw: boolean }) {
  const selectedOp = useWorkspace((s) => s.selectedOp);
  const address = useWorkspace((s) => s.address);
  const set = useWorkspace((s) => s.set);
  const codeSize = useAppearance((s) => s.codeSize);
  const root = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => {
    if (!raw)
      return selectedOp
        ? rows.findIndex((r) => "id" in r && r.id === selectedOp)
        : -1;
    return rows.findIndex((r) => r.address === address);
  }, [raw, rows, address, selectedOp]);
  const view = useListingWindow<HTMLDivElement>(
    root,
    rows.length,
    selected,
    raw ? 36 + codeSize * 3 : codeSize + 16,
  );
  const large = !!view.measure;
  useLayoutEffect(() => {
    if (!root.current) return;
    if (selected < 0) root.current.scrollTop = 0;
    else if (!large)
      root.current
        .querySelector("[aria-current]")
        ?.scrollIntoView({ block: "nearest" });
  }, [rows, selected, large]);

  const inspectInstruction = (i: Instruction) => {
    const ops = fn.operations.filter((op) => op.address === i.address);
    const retained = ops.find((op) => op.id === selectedOp);
    set({
      address: i.address,
      selectedOp: retained?.id ?? (ops.length === 1 ? ops[0].id : null),
      inspection: null,
    });
  };
  return (
    <div
      ref={root}
      className="scroll-pane pcode-pane"
      role="list"
      aria-label={raw ? "Instruction semantics" : "SSA operations"}
    >
      {view.before > 0 && <div aria-hidden style={{ height: view.before }} />}
      {rows.slice(view.begin, view.end).map((r, relative) => {
        const index = view.begin + relative;
        const active = index === selected;
        return (
          <div
            key={"id" in r ? r.id : r.address}
            ref={view.measure}
            data-index={index}
            role="listitem"
            aria-posinset={index + 1}
            aria-setsize={rows.length}
          >
            {"pcode" in r ? (
              <div className={`raw-instruction ${active ? "selected" : ""}`}>
                <button
                  className="text-link mono"
                  aria-current={active || undefined}
                  onClick={() => inspectInstruction(r)}
                >
                  {r.address} · {r.text}
                </button>
                {r.pcode.map((p, i) => (
                  <pre key={i}>{p.text}</pre>
                ))}
              </div>
            ) : (
              <OperationRow op={r} active={active} onSelect={onSelect} />
            )}
          </div>
        );
      })}
      {view.after > 0 && <div aria-hidden style={{ height: view.after }} />}
    </div>
  );
}
