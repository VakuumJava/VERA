import type { Operation } from "../lib/types";

export function operationText(op: Operation) {
  if (op.synthetic && op.parameter) {
    return `parameter ${op.parameter.index + 1}: ${op.parameter.name}${op.binding ? ` ← ${op.binding.text}` : " (function input)"}`;
  }
  return `${op.output ? `${op.output.text} = ` : ""}${op.opcode}(${op.inputs.map((i) => i.text).join(", ")})`;
}
export function OperationRow({
  op,
  onSelect,
  active,
}: {
  op: Operation;
  onSelect: (op: Operation) => void;
  active: boolean;
}) {
  return (
    <button
      className={`operation-row ${active ? "selected" : ""}`}
      aria-current={active || undefined}
      onClick={() => onSelect(op)}
    >
      <span className="mono operation-address">
        {op.synthetic ? "binding" : op.address}
      </span>
      <code>{operationText(op)}</code>
    </button>
  );
}
export function OperationRows({
  operations,
  onSelect,
  selected,
}: {
  operations: Operation[];
  onSelect: (op: Operation) => void;
  selected: string | null;
}) {
  return (
    <div className="operation-list">
      {operations.map((op) => (
        <OperationRow
          key={op.id}
          op={op}
          active={selected === (op.original_id ?? op.id)}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
