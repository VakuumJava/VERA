import { ArrowRight } from "lucide-react";
import type { FunctionDetail, Operand } from "../lib/types";
import { useWorkspace } from "../lib/store";
import { functionValues, valueFormats, valueLabel } from "./values";
import { statusNames } from "./statusNames";

/** What is known about a value, in one short line. */
function describe(fn: FunctionDetail, value: Operand, sample?: string) {
  const fact = fn.values[value.id];
  if (sample && !fact?.value) return `Sample · ${sample}`;
  if (value.constant && fact?.value) {
    const { unsigned, ascii } = valueFormats(fact.value, value.size * 8);
    const readable = /^[\x20-\x7e]+$/.test(ascii);
    return readable ? `${unsigned} · "${ascii}"` : unsigned;
  }
  if (!fact) return "No value";
  if (fact.status === "argument") return statusNames.argument;
  return fact.value ?? fact.expression ?? statusNames[fact.status];
}

/** A value that another one is made of. Selecting it inspects that value. */
export function Binding({
  fn,
  value,
  step = false,
}: {
  fn: FunctionDetail;
  value: Operand;
  /** Shown as the operation that assigns it rather than by name. */
  step?: boolean;
}) {
  const inspect = useWorkspace((s) => s.inspect);
  const sample = useWorkspace((s) => s.preview?.values.get(value.id));
  const op = functionValues(fn).producers.get(value.id);
  const open = () => {
    const token = fn.line_map.find(
      (t) => t.value_id === value.id && (!op || t.operation_id === op.id),
    );
    inspect(
      { valueId: value.id, token },
      op?.address ?? token?.address,
      op?.id ?? token?.operation_id,
    );
  };
  return (
    <button className="value-binding" onClick={open}>
      <span>
        {step ? op?.opcode : <code>{valueLabel(value)}</code>}
        <small>{op?.address ?? `${value.size * 8} bits`}</small>
      </span>
      <span>
        <code>{describe(fn, value, sample)}</code>
        <ArrowRight size={12} />
      </span>
    </button>
  );
}
