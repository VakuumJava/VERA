import { memo } from "react";
import type { Node, NodeProps } from "@xyflow/react";
import { useMark } from "../edits/annotations";
import type { FunctionInfo } from "../lib/types";
import { Ports } from "./Canvas";

export interface CallData extends Record<string, unknown> {
  fn: FunctionInfo;
  callers: number;
  callees: number;
  role: "focus" | "caller" | "callee";
  onPath: boolean;
}

/** One function of the call graph. Far away only its name stays readable. */
export const CallNode = memo(function CallNode({
  data: { fn, callers, callees, role, onPath },
}: NodeProps<Node<CallData>>) {
  const mark = useMark(fn.address);
  return (
    <div
      className="call-node"
      data-function={fn.address}
      data-mark={mark ?? undefined}
      data-role={role}
      data-external={fn.external || undefined}
      data-path={onPath || undefined}
    >
      <Ports horizontal />
      <strong data-peek={fn.external ? undefined : fn.address}>
        {fn.name}
      </strong>
      <span>
        {fn.external ? "imported" : <code>{fn.address}</code>}
        <small title={`${callers} callers · ${callees} callees`}>
          {callers} in · {callees} out
        </small>
      </span>
      <strong className="flow-far" aria-hidden="true">
        {fn.name}
      </strong>
    </div>
  );
});
