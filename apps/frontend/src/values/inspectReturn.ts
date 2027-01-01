import { useWorkspace } from "../lib/store";
import type { FunctionDetail } from "../lib/types";
import { returnValue } from "./values";

/** Shows the returned value at the return statement that gives it. */
export function inspectReturn(fn: FunctionDetail) {
  const returned = returnValue(fn);
  if (!returned) return;
  const op = fn.operations.find(
    (o) => o.opcode === "RETURN" && o.inputs[1]?.id === returned.id,
  );
  const token = fn.line_map.find(
    (t) => t.operation_id === op?.id && t.text === "return",
  );
  useWorkspace
    .getState()
    .inspect(
      { valueId: returned.id, token, label: "Return value" },
      op?.address,
      op?.id,
    );
}
