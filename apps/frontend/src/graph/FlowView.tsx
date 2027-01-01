import { memo, useMemo, useState } from "react";
import { ReactFlowProvider, type Node, type NodeProps } from "@xyflow/react";
import { ArrowUpRight, Repeat, UnfoldVertical } from "lucide-react";
import { useFunction, useFunctions, useIntelligence } from "../lib/queries";
import { useNotes } from "../edits/annotations";
import { useWorkspace } from "../lib/store";
import { callTargets } from "../lib/calls";
import { renamedSymbols } from "../code/selection";
import type { Address, Annotation, FunctionDetail } from "../lib/types";
import { Asm } from "../code/Asm";
import { Empty, ErrorState, Loading } from "../ui/Common";
import { usePatchedCode } from "../edits/patches";
import { PatchedNotice } from "../edits/PatchedNotice";
import { analyzeFlow, blockAt, type FlowBlock } from "./cfg";
import { Canvas, Ports } from "./Canvas";
import { usePlaced } from "./usePlaced";

const line = 19,
  header = 27,
  character = 6.95;
const head = 40,
  foot = 6;

interface BlockData extends Record<string, unknown> {
  block: FlowBlock;
  open: boolean;
  calls: Map<Address, { address: Address; name: string }>;
  notes: Map<Address, Annotation>;
  // New code at the first replaced instruction, nothing at the others.
  patched: Map<Address, string | null>;
  renamed: Map<string, string>;
  dead: string | null;
  expand: (id: string) => void;
}
const folded = (block: FlowBlock, open: boolean) =>
  !open && block.instructions.length > head + foot + 4;

const Block = memo(function Block({ data }: NodeProps<Node<BlockData>>) {
  const { block, notes, calls, patched } = data;
  const address = useWorkspace((s) =>
    s.address && block.instructions.some((i) => i.address === s.address)
      ? s.address
      : null,
  );
  const fold = folded(block, data.open);
  const rows = fold
    ? [
        ...block.instructions.slice(0, head),
        null,
        ...block.instructions.slice(-foot),
      ]
    : block.instructions;
  const select = (at: Address) => {
    const { set } = useWorkspace.getState();
    set({ address: at, selectedOp: null, inspection: null });
  };
  return (
    <div
      className="flow-block"
      data-entry={block.entry || undefined}
      data-exit={block.exit || undefined}
      data-loop={Math.min(block.depth, 3) || undefined}
      data-dead={!!data.dead || !block.reachable || undefined}
      data-current={!!address || undefined}
    >
      <Ports />
      <header>
        <code>{block.address}</code>
        {block.entry && <span className="flow-mark">entry</span>}
        {block.header && (
          <span
            className="flow-mark flow-mark--loop"
            title="Target of a back edge"
          >
            <Repeat size={11} /> loop
          </span>
        )}
        {block.exit && !block.entry && <span className="flow-mark">exit</span>}
        {data.dead ? (
          <span className="flow-mark flow-mark--dead" title={data.dead}>
            unreachable · proven
          </span>
        ) : (
          !block.reachable && (
            <span
              className="flow-mark flow-mark--dead"
              title="No path from the entry block in this graph"
            >
              no path from entry
            </span>
          )
        )}
        <small>{block.instructions.length}</small>
      </header>
      <div className="flow-lines">
        {rows.map((item) => {
          if (!item)
            return (
              <button
                key="fold"
                className="flow-fold nodrag"
                onClick={(e) => {
                  e.stopPropagation();
                  data.expand(block.id);
                }}
              >
                <UnfoldVertical size={12} />
                {block.instructions.length - head - foot} more instructions
              </button>
            );
          const call = calls.get(item.address);
          const note = notes.get(item.address)?.comment;
          return (
            <div
              className="flow-line"
              key={item.address}
              data-at={item.address}
              data-replaced={patched.has(item.address) || undefined}
              data-selected={address === item.address || undefined}
            >
              <button
                className="nodrag"
                title={`${item.address} · ${item.bytes}\n${item.text}${note ? `\n; ${note}` : ""}`}
                onClick={() => select(item.address)}
              >
                <Asm text={item.text} renamed={data.renamed} />
                {patched.get(item.address) && (
                  <span className="flow-patch">
                    {patched.get(item.address)}
                  </span>
                )}
                {note && (
                  <span className="asm-note">; {note.split("\n")[0]}</span>
                )}
              </button>
              {call && (
                <button
                  className="flow-jump nodrag"
                  aria-label={`Open ${call.name || call.address}`}
                  title={`Open ${call.name || call.address}`}
                  data-peek={call.address}
                  onClick={(e) => {
                    e.stopPropagation();
                    useWorkspace
                      .getState()
                      .navigate(call.address, { callSite: item.address });
                  }}
                >
                  <ArrowUpRight size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <strong className="flow-far" aria-hidden="true">
        {block.address}
      </strong>
    </div>
  );
});
const nodeTypes = { block: Block };

export function FlowView() {
  const query = useFunction();
  const address = useWorkspace((s) => s.address);
  if (!useWorkspace.getState().functionAddress)
    return (
      <Empty title="Select a function">
        Its basic blocks appear here with branch directions and loops.
      </Empty>
    );
  if (query.isPending) return <Loading>Reading control flow…</Loading>;
  if (query.isError)
    return <ErrorState error={query.error} retry={() => query.refetch()} />;
  return (
    <ReactFlowProvider>
      <Flow key={query.data.address} fn={query.data} address={address} />
    </ReactFlowProvider>
  );
}

function Flow({
  fn,
  address,
}: {
  fn: FunctionDetail;
  address: Address | null;
}) {
  const notes = useNotes();
  // Read a finished deobfuscation report. Opening a graph never starts one.
  const report = useIntelligence(false).data;
  const flow = useMemo(() => analyzeFlow(fn.cfg, fn.address), [fn]);
  const calls = useMemo(() => callTargets(fn), [fn]);
  const functions = useFunctions().data;
  const renamed = useMemo(() => renamedSymbols(functions), [functions]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groups = usePatchedCode(fn.address);
  const patched = useMemo(
    () =>
      new Map(
        (groups ?? []).flatMap((group) =>
          group.replaces.map((at, i): [Address, string | null] => [
            at,
            i ? null : group.listing.map((row) => row.text).join("; "),
          ]),
        ),
      ),
    [groups],
  );
  const boxes = useMemo(
    () =>
      flow.blocks.map((block) => {
        const longest = Math.max(
          0,
          ...block.instructions.map((i) => {
            const note = notes.get(i.address)?.comment?.split("\n")[0];
            return (
              i.text.length +
              (calls.has(i.address) ? 4 : 0) +
              (note ? Math.min(note.length, 34) + 5 : 0) +
              (patched.get(i.address)?.length ?? -3) +
              3
            );
          }),
        );
        const rows = folded(block, open.has(block.id))
          ? head + foot + 1
          : Math.max(1, block.instructions.length);
        return {
          id: block.id,
          width: Math.round(
            Math.max(214, Math.min(540, longest * character + 30)),
          ),
          height: header + rows * line + 11,
          first: block.entry,
        };
      }),
    [flow, open, calls, notes, patched],
  );
  // A new comment can widen a block, so sizes belong to the key. The part before
  // the bar names the view: the camera returns home only when that part changes.
  const { placed, key, busy, error } = usePlaced(
    `${fn.address}:${[...open].sort().join(",")}|${boxes.map((b) => b.width).join()}`,
    boxes,
    flow.edges,
    "DOWN",
  );
  const nodes = useMemo<Node<BlockData>[]>(() => {
    if (!placed) return [];
    const dead = new Map(
      (report?.unreachable_blocks ?? []).map((b) => [b.address, b.reason]),
    );
    const size = new Map(boxes.map((b) => [b.id, b]));
    return flow.blocks.flatMap((block) => {
      const position = placed.positions.get(block.id),
        box = size.get(block.id);
      if (!position || !box) return [];
      return {
        id: block.id,
        type: "block",
        position,
        width: box.width,
        height: box.height,
        ariaLabel: `Block ${block.address}, ${block.instructions.length} instructions`,
        data: {
          block,
          calls,
          notes,
          patched,
          renamed,
          open: open.has(block.id),
          dead: dead.get(block.address) ?? null,
          expand: (id: string) => setOpen((v) => new Set(v).add(id)),
        },
      };
    });
  }, [placed, flow, boxes, notes, patched, renamed, report, open, calls]);
  const edges = useMemo(
    () =>
      placed
        ? flow.edges.map((edge) => ({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            type: "route",
            data: {
              points: placed.routes.get(edge.id) ?? [],
              tone: edge.back && edge.kind === "next" ? "back" : edge.kind,
              strong: edge.back,
              tag:
                edge.kind === "taken"
                  ? "T"
                  : edge.kind === "fallthrough"
                    ? "F"
                    : undefined,
              title: `${{ taken: "Branch taken", fallthrough: "Branch not taken", next: "Next block", case: "Switch case" }[edge.kind]}${edge.back ? " · back edge" : ""}`,
            },
          }))
        : [],
    [placed, flow],
  );
  if (!flow.blocks.length)
    return (
      <Empty title="No control flow available">
        IDA returned no basic blocks for this function.
      </Empty>
    );
  if (error) return <ErrorState error={error} />;
  const current = blockAt(flow.blocks, address)?.id ?? null;
  const exits = flow.blocks.filter((b) => b.exit).length;
  return (
    <div className="graph-pane" aria-busy={busy}>
      <div className="graph-bar">
        <strong>{fn.name}</strong>
        <span>
          {flow.blocks.length} {flow.blocks.length === 1 ? "block" : "blocks"}
        </span>
        <span>
          {flow.loops} {flow.loops === 1 ? "loop" : "loops"}
        </span>
        <span>
          {exits} {exits === 1 ? "exit" : "exits"}
        </span>
        <span
          title="Edges minus nodes plus two. Counts independent paths."
          className="graph-extra"
        >
          complexity {flow.edges.length - flow.blocks.length + 2}
        </span>
        <span className="graph-legend" aria-label="Edge colours">
          <i className="tone--taken">T taken</i>
          <i className="tone--fallthrough">F not taken</i>
          {flow.loops > 0 && <i className="tone--back">back edge</i>}
        </span>
      </div>
      <PatchedNotice address={fn.address} />
      {placed ? (
        <Canvas
          label={`Control flow of ${fn.name}`}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          view={key.split("|")[0]}
          home={flow.entry}
          target={current}
          top
          onOpen={(node) => {
            const block = flow.blocks.find((b) => b.id === node.id);
            if (!block) return;
            const state = useWorkspace.getState();
            if (!block.instructions.some((i) => i.address === state.address))
              state.set({
                address: block.address,
                selectedOp: null,
                inspection: null,
              });
            state.showPane("decompiler");
          }}
        />
      ) : (
        <Loading>Placing {flow.blocks.length} blocks…</Loading>
      )}
    </div>
  );
}
