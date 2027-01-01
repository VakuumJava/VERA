import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Background,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import { create } from "zustand";
import { LocateFixed, Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { animate } from "../lib/appearance";
import { roundedPath, type Point } from "./layout";

// Hover lives outside the node list: moving the pointer restyles only the
// edges of one block, never the whole graph.
export const useHover = create<{ id: string | null }>(() => ({ id: null }));

export const glide = () => (animate() ? 280 : 0);

export type Tone = "taken" | "fallthrough" | "next" | "case" | "back" | string;
export interface RouteData extends Record<string, unknown> {
  points: Point[];
  tone: Tone;
  tag?: string;
  title?: string;
  strong?: boolean;
  // Drawn only while one of its ends is under the pointer.
  quiet?: boolean;
}

const Route = memo(function Route({
  id,
  source,
  target,
  data,
}: EdgeProps<Edge<RouteData>>) {
  const active = useHover((s) => s.id === source || s.id === target);
  if (!data?.points.length || (data.quiet && !active)) return null;
  const path = roundedPath(data.points);
  const start = data.points[0];
  const horizontal =
    data.points.length > 1 && Math.abs(data.points[1].y - start.y) < 0.5;
  return (
    <g
      className={`route route--${data.tone}`}
      data-active={active || undefined}
      data-strong={data.strong || undefined}
    >
      <path
        className="route-line"
        d={path}
        markerEnd={`url(#tip-${tip(data.tone)})`}
      />
      <path id={id} className="route-hit" d={path}>
        {data.title && <title>{data.title}</title>}
      </path>
      {data.tag && (
        <EdgeLabelRenderer>
          <span
            className={`route-tag route-tag--${data.tone}`}
            style={{
              transform: `translate(-50%, -50%) translate(${start.x + (horizontal ? 12 : 0)}px, ${start.y + (horizontal ? 0 : 11)}px)`,
            }}
          >
            {data.tag}
          </span>
        </EdgeLabelRenderer>
      )}
    </g>
  );
});
const tones = ["taken", "fallthrough", "back", "memory", "argument"];
const tip = (tone: Tone) => (tones.includes(tone) ? tone : "next");
const edgeTypes = { route: Route };

export function Ports({ horizontal = false }: { horizontal?: boolean }) {
  return (
    <>
      <Handle
        type="target"
        position={horizontal ? Position.Left : Position.Top}
        isConnectable={false}
      />
      <Handle
        type="source"
        position={horizontal ? Position.Right : Position.Bottom}
        isConnectable={false}
      />
    </>
  );
}

function Tools({ center, fit }: { center?: () => void; fit: () => void }) {
  const flow = useReactFlow();
  return (
    <div className="graph-tools" role="group" aria-label="Graph view">
      {center && (
        <button
          className="icon-button"
          aria-label="Center selection"
          title="Center the selected block"
          onClick={center}
        >
          <LocateFixed size={15} />
        </button>
      )}
      <button
        className="icon-button"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={() => void flow.zoomIn({ duration: glide() })}
      >
        <ZoomIn size={15} />
      </button>
      <button
        className="icon-button"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={() => void flow.zoomOut({ duration: glide() })}
      >
        <ZoomOut size={15} />
      </button>
      <button
        className="icon-button"
        aria-label="Fit graph"
        title="Fit the whole graph"
        onClick={fit}
      >
        <Maximize size={15} />
      </button>
    </div>
  );
}

export function Canvas({
  label,
  nodes,
  edges,
  nodeTypes,
  view,
  home,
  target,
  top = false,
  onOpen,
  onPick,
  children,
}: {
  label: string;
  nodes: Node[];
  edges: Edge<RouteData>[];
  nodeTypes: NodeTypes;
  // A new key means a new layout and a new starting position.
  view: string;
  home: string | null;
  // The node the rest of the workspace points at.
  target: string | null;
  top?: boolean;
  onPick?: (node: Node) => void;
  onOpen?: (node: Node) => void;
  children?: ReactNode;
}) {
  const flow = useReactFlow();
  const far = useStore((s) => s.transform[2] < 0.46);
  const ready = useStore((s) => s.width > 0 && s.height > 0);
  // React Flow measures its parent on mount. A docked pane gets its size one
  // frame later, so the graph waits for it.
  const [sized, setSized] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width && entry.contentRect.height) {
        setSized(true);
        watch.disconnect();
      }
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const placed = useRef("");
  const known = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const box = (id: string | null) => {
    const node = nodes.find((n) => n.id === id);
    return node
      ? {
          x: node.position.x,
          y: node.position.y,
          width: node.width ?? 0,
          height: node.height ?? 0,
        }
      : null;
  };
  // Whole-graph view that keeps clear of the tool column on the left.
  const frame = (most: number, duration: number) => {
    const pane = root.current?.getBoundingClientRect();
    if (!pane || !nodes.length) return 0;
    let left = Infinity,
      right = -Infinity,
      upper = Infinity,
      lower = -Infinity;
    for (const node of nodes) {
      left = Math.min(left, node.position.x);
      upper = Math.min(upper, node.position.y);
      right = Math.max(right, node.position.x + (node.width ?? 0));
      lower = Math.max(lower, node.position.y + (node.height ?? 0));
    }
    const inset = 58,
      margin = 22;
    const zoom = Math.max(
      0.05,
      Math.min(
        most,
        (pane.width - inset - margin) / (right - left),
        (pane.height - margin * 2) / (lower - upper),
      ),
    );
    if (duration >= 0)
      void flow.setViewport(
        {
          x:
            inset +
            (pane.width - inset - margin - (right - left) * zoom) / 2 -
            left * zoom,
          y: (pane.height - (lower - upper) * zoom) / 2 - upper * zoom,
          zoom,
        },
        { duration },
      );
    return zoom;
  };
  const center = (id: string | null, duration = glide()) => {
    const rect = box(id);
    if (!rect) return;
    const pane = root.current?.getBoundingClientRect();
    const zoom = Math.max(0.7, Math.min(1.15, flow.getZoom()));
    // A block taller than the pane is aligned to its first instruction.
    const tall = pane && rect.height * zoom > pane.height - 60;
    // With nothing on one side, the free space goes to the side with nodes.
    let shift = 0;
    if (pane && !top) {
      const before = nodes.some((n) => n.position.x < rect.x - 1),
        after = nodes.some((n) => n.position.x > rect.x + rect.width);
      if (before !== after)
        shift =
          ((after ? 1 : -1) *
            Math.max(0, pane.width / 2 - 76 - (rect.width * zoom) / 2)) /
          zoom;
    }
    void flow.setCenter(
      rect.x + rect.width / 2 + shift,
      tall ? rect.y + (pane.height / 2 - 40) / zoom : rect.y + rect.height / 2,
      { zoom, duration },
    );
  };

  useEffect(() => {
    if (!ready || !nodes.length || placed.current === view) return;
    placed.current = view;
    known.current = target;
    const pane = root.current?.getBoundingClientRect();
    if (!pane) return;
    if (frame(1.1, -1) > (top ? 0.78 : 0.6)) {
      frame(1.1, 0);
      return;
    }
    const first = target && target !== home ? target : home;
    const rect = box(first);
    if (!rect) return;
    if (top && first === home) {
      const zoom = 0.85;
      void flow.setViewport({
        x: pane.width / 2 - (rect.x + rect.width / 2) * zoom,
        y: 26 - rect.y * zoom,
        zoom,
      });
    } else center(first, 0);
  }, [ready, view, nodes]);

  useEffect(() => {
    if (placed.current !== view || known.current === target) return;
    known.current = target;
    const rect = box(target);
    const pane = root.current?.getBoundingClientRect();
    if (!rect || !pane) return;
    const { x, y, zoom } = flow.getViewport();
    const left = rect.x * zoom + x,
      upper = rect.y * zoom + y;
    const inside =
      left > 8 &&
      upper > 8 &&
      left + rect.width * zoom < pane.width - 8 &&
      upper + rect.height * zoom < pane.height - 8;
    if (!inside) center(target);
  }, [target, nodes, view]);

  return (
    <div className="graph-canvas" data-far={far || undefined} ref={root}>
      {sized && (
        <ReactFlow
          aria-label={label}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          minZoom={0.05}
          maxZoom={1.8}
          colorMode="dark"
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          elevateEdgesOnSelect={false}
          zoomOnDoubleClick={false}
          onlyRenderVisibleElements={nodes.length > 90}
          proOptions={{ hideAttribution: false }}
          // 004 reports a parent without a size. A docked tab that is not in
          // front has none, and the graph keeps its last view until it returns.
          onError={(code, message) => code !== "004" && console.warn(message)}
          onNodeMouseEnter={(_, node) => useHover.setState({ id: node.id })}
          onNodeMouseLeave={() => useHover.setState({ id: null })}
          onNodeClick={(_, node) => {
            // The pointer is already on this node. Never move it away.
            known.current = node.id;
            onPick?.(node);
          }}
          onNodeDoubleClick={(_, node) => onOpen?.(node)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const id = (event.target as HTMLElement)
              .closest(".react-flow__node")
              ?.getAttribute("data-id");
            const node = nodes.find((n) => n.id === id);
            if (
              node &&
              event.target ===
                event.currentTarget.querySelector(
                  `.react-flow__node[data-id="${CSS.escape(node.id)}"]`,
                )
            )
              (onOpen ?? onPick)?.(node);
          }}
        >
          <svg className="graph-tips" aria-hidden="true">
            <defs>
              {["next", ...tones].map((tone) => (
                <marker
                  key={tone}
                  id={`tip-${tone}`}
                  className={`tip tip--${tone}`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M0 .8 7.4 4 0 7.2z" />
                </marker>
              ))}
            </defs>
          </svg>
          <Background color="#232b38" gap={24} size={1} />
          {nodes.length > 14 && (
            <MiniMap
              pannable
              zoomable
              ariaLabel="Graph overview"
              nodeColor={(node) =>
                node.id === target
                  ? "#81e3d3"
                  : node.id === home
                    ? "#85adff"
                    : "#38465c"
              }
              nodeStrokeWidth={0}
              maskColor="rgba(12,15,21,0.66)"
            />
          )}
          <Tools
            center={target ? () => center(target) : undefined}
            fit={() => frame(1.1, glide())}
          />
          {children}
        </ReactFlow>
      )}
    </div>
  );
}
