import { memo } from "react";
import { ArrowUpRight } from "lucide-react";
import { inspectToken } from "../../code/reader";
import { useWorkspace } from "../../lib/store";
import type { FunctionDetail, Operand } from "../../lib/types";
import { functionValues } from "../../values/values";

/** The function's parameters as shortcuts to their values. */
export const Parameters = memo(function Parameters({
  fn,
}: {
  fn: FunctionDetail;
}) {
  const inspect = useWorkspace((s) => s.inspect);
  if (!fn.parameters?.length) return null;
  const inputs = new Map<number, Operand>();
  for (const value of functionValues(fn).nodes.values()) {
    const incoming = fn.values[value.id]?.status === "argument";
    if (incoming && value.parameter_index != null)
      inputs.set(value.parameter_index, value);
  }
  const declarations = new Map(
    fn.line_map
      .filter((token) => token.role === "declaration" && token.symbol_id)
      .map((token) => [token.symbol_id, token]),
  );
  return (
    <div className="quick-parameters">
      {fn.parameters.map(({ index, name, type, symbol_id }) => {
        const input = inputs.get(index);
        const symbol = symbol_id ?? input?.symbol_id;
        const token = symbol ? declarations.get(symbol) : undefined;
        if (!token && !input) return null;
        return (
          <button
            key={index}
            onClick={() => {
              if (token) inspectToken(fn, token);
              else if (input) inspect({ valueId: input.id, label: name });
            }}
          >
            <span>{type}</span>
            <code>{name}</code>
            <ArrowUpRight size={13} />
          </button>
        );
      })}
    </div>
  );
});
