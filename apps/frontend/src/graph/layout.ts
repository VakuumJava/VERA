import ELK, { type ElkNode } from "elkjs/lib/elk-api.js";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";

// ELK runs in its own thread, so a large function never freezes the panes.
let engine: InstanceType<typeof ELK> | null = null;
const elk = () => (engine ??= new ELK({ workerUrl }));

// The engine takes about a second to start. Starting it while the reader is
// still on the overview makes the first graph appear at once.
export const warmLayout = () => {
  void place([{ id: "a", width: 1, height: 1 }], [], "DOWN").catch(() => {});
};

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  id: string;
  width: number;
  height: number;
  // Pins the entry block to the first layer.
  first?: boolean;
}
export interface Link {
  id: string;
  source: string;
  target: string;
}
export interface Placed {
  positions: Map<string, Point>;
  routes: Map<string, Point[]>;
  width: number;
  height: number;
}

// Going back to a function must not repeat seconds of layout. The key is the
// whole input, so a changed graph never gets an old picture.
const KEEP = 12;
const known = new Map<string, Promise<Placed>>();
export function place(
  boxes: Box[],
  links: Link[],
  direction: "DOWN" | "RIGHT",
  gap = 44,
): Promise<Placed> {
  const key = JSON.stringify([
    direction,
    gap,
    boxes.map((b) => [b.id, b.width, b.height, b.first]),
    links.map((l) => [l.id, l.source, l.target]),
  ]);
  const placed = known.get(key) ?? compute(boxes, links, direction, gap);
  known.delete(key);
  known.set(key, placed);
  placed.catch(() => known.delete(key));
  if (known.size > KEEP) known.delete(known.keys().next().value!);
  return placed;
}

async function compute(
  boxes: Box[],
  links: Link[],
  direction: "DOWN" | "RIGHT",
  gap: number,
): Promise<Placed> {
  const down = direction === "DOWN";
  // Keeping the order of the code costs most of the time on a large function.
  // Without it 507 blocks take 1.6 s instead of 4.9 s, and routes are no longer.
  const large = boxes.length > 200;
  const leaving = new Map<string, Link[]>();
  for (const link of links) {
    const list = leaving.get(link.source);
    if (list) list.push(link);
    else leaving.set(link.source, [link]);
  }
  const result: ElkNode = await elk().layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": down ? "34" : "14",
      "elk.spacing.edgeNode": "20",
      "elk.spacing.edgeEdge": "11",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(gap),
      "elk.layered.spacing.edgeNodeBetweenLayers": "18",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "11",
      "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.favorStraightEdges": "true",
      "elk.layered.considerModelOrder.strategy": large
        ? "NONE"
        : "PREFER_EDGES",
      "elk.layered.thoroughness": large ? "1" : "7",
    },
    children: boxes.map((box) => ({
      id: box.id,
      width: box.width,
      height: box.height,
      layoutOptions: {
        "elk.portConstraints": "FIXED_SIDE",
        ...(box.first
          ? { "elk.layered.layering.layerConstraint": "FIRST" }
          : {}),
      },
      ports: [
        {
          id: `${box.id}:in`,
          width: 1,
          height: 1,
          layoutOptions: { "elk.port.side": down ? "NORTH" : "WEST" },
        },
        ...(down
          ? (leaving.get(box.id) ?? []).map((link) => link.id)
          : [box.id]
        ).map((id) => ({
          id: `${id}:out`,
          width: 1,
          height: 1,
          layoutOptions: { "elk.port.side": down ? "SOUTH" : "EAST" },
        })),
      ],
    })),
    edges: links.map((link) => ({
      id: link.id,
      sources: [`${down ? link.id : link.source}:out`],
      targets: [`${link.target}:in`],
    })),
  });
  return {
    width: result.width ?? 0,
    height: result.height ?? 0,
    positions: new Map(
      (result.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]),
    ),
    routes: new Map(
      (result.edges ?? []).map((edge) => {
        const section = edge.sections?.[0];
        return [
          edge.id,
          section
            ? [
                section.startPoint,
                ...(section.bendPoints ?? []),
                section.endPoint,
              ]
            : [],
        ];
      }),
    ),
  };
}

// An orthogonal route with rounded corners.
export function roundedPath(points: Point[], radius = 7) {
  if (points.length < 2) return "";
  let path = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1],
      corner = points[i],
      after = points[i + 1];
    const enter = Math.hypot(corner.x - before.x, corner.y - before.y);
    const leave = Math.hypot(after.x - corner.x, after.y - corner.y);
    const r = Math.min(radius, enter / 2, leave / 2);
    if (r < 0.5) {
      path += `L${corner.x},${corner.y}`;
      continue;
    }
    const from = {
      x: corner.x - ((corner.x - before.x) / enter) * r,
      y: corner.y - ((corner.y - before.y) / enter) * r,
    };
    const to = {
      x: corner.x + ((after.x - corner.x) / leave) * r,
      y: corner.y + ((after.y - corner.y) / leave) * r,
    };
    path += `L${from.x},${from.y}Q${corner.x},${corner.y} ${to.x},${to.y}`;
  }
  const last = points[points.length - 1];
  return `${path}L${last.x},${last.y}`;
}
