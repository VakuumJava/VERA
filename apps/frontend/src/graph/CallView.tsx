import { useEffect, useMemo, useState } from "react";
import { ReactFlowProvider, type Node } from "@xyflow/react";
import { useBinary, useFunctions } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { Address, FunctionInfo } from "../lib/types";
import { Empty, ErrorState, Loading } from "../ui/Common";
import { CallBar, type CallScope } from "./CallBar";
import { CallNode, type CallData } from "./CallNode";
import { CallStrip } from "./CallStrip";
import { callRoot, useCallGraph, type CallGraph } from "./callGraph";
import { Canvas } from "./Canvas";
import { callPath, neighbourhood } from "./cfg";
import { columns, TALL } from "./columns";
import { usePlaced } from "./usePlaced";

const nodeTypes = { call: CallNode };

export function CallView() {
  const graph = useCallGraph();
  const binaryId = useWorkspace((s) => s.binaryId);
  if (!binaryId)
    return (
      <Empty title="Open a binary">
        Callers and callees come from IDA cross references.
      </Empty>
    );
  if (graph.isPending) return <Loading>Reading calls…</Loading>;
  if (graph.isError)
    return <ErrorState error={graph.error} retry={() => graph.refetch()} />;
  if (!graph.data.nodes.length)
    return (
      <Empty title="No functions in the call graph">
        IDA did not return a function for this file.
      </Empty>
    );
  return (
    <ReactFlowProvider>
      <Calls graph={graph.data} />
    </ReactFlowProvider>
  );
}

/** Functions by address, with the names the reader gave them. */
function useNodes(graph: CallGraph) {
  const functions = useFunctions().data;
  return useMemo(() => {
    const names = new Map(functions?.map((f) => [f.address, f.name]));
    return new Map<string, FunctionInfo>(
      graph.nodes.map((n) => [
        n.address,
        { ...n, name: names.get(n.address) ?? n.name },
      ]),
    );
  }, [graph, functions]);
}

function useDegrees({ edges }: CallGraph) {
  return useMemo(() => {
    const callers = new Map<string, number>(),
      callees = new Map<string, number>();
    for (const { source, target } of edges) {
      callees.set(source, (callees.get(source) ?? 0) + 1);
      callers.set(target, (callers.get(target) ?? 0) + 1);
    }
    return (id: string) => ({
      callers: callers.get(id) ?? 0,
      callees: callees.get(id) ?? 0,
    });
  }, [edges]);
}

/** The calls around one function, and how many levels of them are shown. */
function useNear(
  { edges }: CallGraph,
  nodes: Map<string, FunctionInfo>,
  root: string | null,
  { depth, direction, imports }: CallScope,
) {
  return useMemo(() => {
    if (!root) return { near: null, depth: depth ?? 2 };
    const reach = (levels: number) => {
      const visible = (id: string) =>
        nodes.has(id) && (imports || !nodes.get(id)!.external);
      const near = neighbourhood(edges, root, levels, direction, visible);
      return { near, depth: levels };
    };
    if (depth) return reach(depth);
    // Two levels by default. A busy function starts with its direct calls,
    // which are readable, until the reader asks for more.
    const two = reach(2);
    return two.near.distance.size > 60 ? reach(1) : two;
  }, [edges, nodes, root, depth, direction, imports]);
}

const widthOf = (name = "") =>
  Math.round(Math.max(168, Math.min(300, name.length * 7.3 + 32)));

function Calls({ graph }: { graph: CallGraph }) {
  const current = useWorkspace((s) => s.functionAddress);
  const navigate = useWorkspace((s) => s.navigate);
  const entry = useBinary().data?.metadata?.entrypoint;
  const nodes = useNodes(graph);
  const degree = useDegrees(graph);
  const start = useMemo(() => callRoot(graph, entry), [graph, entry]);
  const [focus, setFocus] = useState<string | null>(current ?? start);
  useEffect(() => {
    if (current && nodes.has(current)) setFocus(current);
  }, [current, nodes]);
  const root = focus && nodes.has(focus) ? focus : start;
  const [scope, setScope] = useState<CallScope>({
    direction: "both",
    depth: null,
    imports: true,
  });
  const { near, depth } = useNear(graph, nodes, root, scope);

  const links = useMemo(
    () =>
      (near?.edges ?? []).map(({ source, target }) => ({
        id: `${source}>${target}`,
        source,
        target,
      })),
    [near],
  );
  const boxes = useMemo(
    () =>
      [...(near?.distance.keys() ?? [])].map((id) => ({
        id,
        width: widthOf(nodes.get(id)?.name),
        height: 52,
      })),
    [near, nodes],
  );
  // ELK reads best for small graphs. A busy function gets columns instead.
  const wide = useMemo(() => {
    if (!near) return null;
    const count = new Map<number, number>();
    for (const level of near.distance.values())
      count.set(level, (count.get(level) ?? 0) + 1);
    if (Math.max(...count.values()) <= TALL) return null;
    return columns(boxes, links, near.distance, (id) => {
      const fn = nodes.get(id);
      // Own functions in file order, then imports by name.
      return fn?.external ? `~${fn.name}` : id.padStart(18, "0");
    });
  }, [near, boxes, links, nodes]);
  const { placed, key, busy, error } = usePlaced(
    `${root}:${depth}:${scope.direction}:${scope.imports}`,
    boxes,
    links,
    "RIGHT",
    72,
    wide,
  );

  const path = useMemo(
    () => (root && start ? callPath(graph.edges, start, root) : null),
    [graph, root, start],
  );
  const flowNodes = useMemo(() => {
    if (!placed || !near) return [];
    return boxes.flatMap(({ id, width, height }): Node<CallData>[] => {
      const position = placed.positions.get(id),
        fn = nodes.get(id);
      if (!position || !fn) return [];
      const distance = near.distance.get(id) ?? 0;
      const role =
        distance === 0 ? "focus" : distance < 0 ? "caller" : "callee";
      return [
        {
          id,
          type: "call",
          position,
          width,
          height,
          ariaLabel: `${fn.name}, ${fn.external ? "imported" : fn.address}`,
          data: { fn, ...degree(id), role, onPath: !!path?.includes(id) },
        },
      ];
    });
  }, [placed, near, boxes, nodes, degree, path]);
  const flowEdges = useMemo(() => {
    if (!placed) return [];
    return links.map((link) => {
      const at = path?.indexOf(link.source) ?? -1;
      const strong = at >= 0 && path?.[at + 1] === link.target;
      return {
        ...link,
        type: "route",
        data: {
          points: placed.routes.get(link.id) ?? [],
          tone: strong ? "path" : "next",
          strong,
          quiet: wide?.side.has(link.id) && !strong,
          title: `${nodes.get(link.source)?.name} calls ${nodes.get(link.target)?.name}`,
        },
      };
    });
  }, [placed, links, path, nodes, wide]);

  if (error) return <ErrorState error={error} />;
  const shown = root ? nodes.get(root) : undefined;
  const aside = wide?.side.size ?? 0;
  return (
    <div className="graph-pane" aria-busy={busy}>
      <CallBar
        nodes={nodes}
        scope={scope}
        depth={depth}
        setScope={setScope}
        setFocus={setFocus}
      >
        {boxes.length} of {graph.nodes.length} functions
        {near?.truncated ? " · limited" : ""}
      </CallBar>
      {placed ? (
        <Canvas
          label="Call graph"
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          view={key}
          home={root}
          target={root}
          onPick={(node) => setFocus(node.id)}
          onOpen={(node) => {
            if (!nodes.get(node.id)?.external) navigate(node.id as Address);
          }}
        >
          {aside > 0 && (
            <p className="graph-note">
              {aside} more {aside === 1 ? "call" : "calls"} between these
              functions. Point at one to see its own.
            </p>
          )}
        </Canvas>
      ) : (
        <Loading>Placing calls…</Loading>
      )}
      {shown && (
        <CallStrip
          key={shown.address}
          fn={shown}
          path={path}
          nameOf={(id) => nodes.get(id)?.name ?? id}
          setFocus={setFocus}
        />
      )}
    </div>
  );
}
