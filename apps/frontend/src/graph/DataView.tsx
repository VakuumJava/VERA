import { memo, useMemo } from "react";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { useFunction, useIntelligence } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type {
  Address,
  FunctionDetail,
  GraphEdge,
  Operation,
} from "../lib/types";
import { Empty, ErrorState, Loading } from "../ui/Common";
import { Canvas, Ports } from "./Canvas";
import { usePlaced } from "./usePlaced";

const budget = 500,
  edgeBudget = 1500;

interface OpData extends Record<string, unknown> {
  op: Operation;
  text: string;
  target: boolean;
}
const describe = (op: Operation) =>
  op.synthetic
    ? `parameter ${(op.parameter?.index ?? 0) + 1}: ${op.parameter?.name}`
    : [op.output?.text, op.inputs.map((i) => i.text).join(", ")]
        .filter(Boolean)
        .join(" ← ");
const OpNode = memo(function OpNode({ data }: NodeProps<Node<OpData>>) {
  const selected = useWorkspace(
    (s) => s.selectedOp === (data.op.original_id ?? data.op.id),
  );
  return (
    <div
      className="op-node"
      data-current={selected || undefined}
      data-target={data.target || undefined}
    >
      <Ports />
      <header>
        <strong>{data.op.opcode}</strong>
        {data.op.output && <small>{data.op.output.size * 8}-bit</small>}
        <code>{data.op.synthetic ? "input" : data.op.address}</code>
      </header>
      <span title={data.text}>{data.text || "—"}</span>
      {data.op.function_name && <em>{data.op.function_name}</em>}
      <strong className="flow-far" aria-hidden="true">
        {data.op.opcode}
      </strong>
    </div>
  );
});
const nodeTypes = { op: OpNode };

export function DataView() {
  const slice = useWorkspace((s) => s.slice);
  const functionAddress = useWorkspace((s) => s.functionAddress);
  const fn = useFunction(),
    intel = useIntelligence(!slice);
  if (!functionAddress)
    return (
      <Empty title="Select a function">
        Values and the operations that produce them appear here.
      </Empty>
    );
  const error = fn.error || (!slice && intel.error);
  if (error) return <ErrorState error={error} />;
  const source = slice
    ? { nodes: slice.operations, edges: slice.edges }
    : intel.data?.data_flow;
  if (!source || !fn.data) return <Loading>Reading data flow…</Loading>;
  return (
    <ReactFlowProvider>
      <Data
        fn={fn.data}
        source={source}
        target={slice?.target ?? null}
        name={
          slice
            ? `${slice.direction === "backward" ? "Backward" : "Forward"} slice`
            : "Data dependencies"
        }
        view={`${fn.data.address}:${slice ? `${slice.target}:${slice.direction}:${slice.included}` : "all"}`}
      />
    </ReactFlowProvider>
  );
}

function Data({
  fn,
  source,
  target,
  name,
  view,
}: {
  fn: FunctionDetail;
  source: { nodes: Operation[]; edges: GraphEdge[] };
  target: string | null;
  name: string;
  view: string;
}) {
  const selected = useWorkspace((s) => s.selectedOp);
  const { ops, links, kinds } = useMemo(() => {
    const ops = source.nodes.slice(0, budget);
    const ids = new Set(ops.map((o) => o.id));
    const kinds = new Map<string, GraphEdge>();
    for (const edge of source.edges) {
      if (kinds.size >= edgeBudget) break;
      if (ids.has(edge.source) && ids.has(edge.target))
        kinds.set(`${edge.source}>${edge.target}`, edge);
    }
    return {
      ops,
      kinds,
      links: [...kinds].map(([id, e]) => ({
        id,
        source: e.source,
        target: e.target,
      })),
    };
  }, [source]);
  const boxes = useMemo(
    () =>
      ops.map((op) => ({
        id: op.id,
        width: Math.round(
          Math.max(
            (op.opcode.length + op.address.length + 7) * 7.1 + 42,
            Math.min(340, describe(op).length * 7.6 + 28),
          ),
        ),
        height: op.function_name ? 68 : 52,
      })),
    [ops],
  );
  const { placed, key, busy, error } = usePlaced(
    view,
    boxes,
    links,
    "DOWN",
    34,
  );
  const nodes = useMemo<Node<OpData>[]>(() => {
    if (!placed || key !== view) return [];
    const size = new Map(boxes.map((b) => [b.id, b]));
    return ops.flatMap((op) => {
      const position = placed.positions.get(op.id),
        box = size.get(op.id);
      if (!position || !box) return [];
      return {
        id: op.id,
        type: "op",
        position,
        width: box.width,
        height: box.height,
        ariaLabel: `${op.opcode} at ${op.address}`,
        data: {
          op,
          text: describe(op),
          target: (op.original_id ?? op.id) === target,
        },
      };
    });
  }, [placed, key, view, ops, boxes, target]);
  const edges = useMemo(
    () =>
      placed && key === view
        ? links.map((link) => {
            const edge = kinds.get(link.id)!;
            const kind = edge.kind ?? edge.label;
            return {
              ...link,
              type: "route",
              data: {
                points: placed.routes.get(link.id) ?? [],
                tone:
                  kind === "possible-memory"
                    ? "memory"
                    : kind === "argument" || kind === "return"
                      ? "argument"
                      : "next",
                title: [kind?.replace("-", " "), edge.variable]
                  .filter(Boolean)
                  .join(" · "),
              },
            };
          })
        : [],
    [placed, key, view, links, kinds],
  );
  if (error) return <ErrorState error={error} />;
  if (!ops.length)
    return (
      <Empty title="No data dependencies">
        This function has no operations that pass a value to another one.
      </Empty>
    );
  const first = ops[0].id;
  const current = selected
    ? (ops.find((o) => (o.original_id ?? o.id) === selected)?.id ?? null)
    : null;
  const pick = (node: Node) => {
    const { op } = node.data as OpData;
    const state = useWorkspace.getState();
    if (op.synthetic) return;
    const id = op.original_id ?? op.id;
    if (op.function_address && op.function_address !== fn.address)
      state.navigate(op.function_address, {
        address: op.address as Address,
        selectedOp: id,
        mode: "RAW",
      });
    else state.set({ address: op.address, selectedOp: id });
  };
  return (
    <div className="graph-pane" aria-busy={busy}>
      <div className="graph-bar">
        <strong>{name}</strong>
        <span>
          {ops.length} {ops.length === 1 ? "operation" : "operations"}
        </span>
        <span>{links.length} dependencies</span>
        {source.nodes.length > budget && (
          <span className="graph-limit">
            first {budget} of {source.nodes.length}
          </span>
        )}
        <span className="graph-legend" aria-label="Edge colours">
          <i>value</i>
          <i className="tone--argument">argument or return</i>
          <i className="tone--memory">possible memory</i>
        </span>
      </div>
      {placed && key === view ? (
        <Canvas
          label={name}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          view={key}
          home={first}
          target={current}
          top
          onPick={pick}
        />
      ) : (
        <Loading>Placing {ops.length} operations…</Loading>
      )}
    </div>
  );
}
