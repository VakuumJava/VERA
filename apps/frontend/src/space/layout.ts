import type { Address, FunctionInfo, GraphEdge, Section } from "../lib/types";
import { hilbert } from "./hilbert";

export interface SpaceNode {
  id: Address;
  fn: FunctionInfo;
  // Direct calls between the program entry and this function.
  layer: number;
  // False when no chain of direct calls leads here from the entry.
  reached: boolean;
  x: number;
  y: number;
  z: number;
  radius: number;
}
export interface CallSpace {
  nodes: SpaceNode[];
  index: Map<string, number>;
  layers: number;
  extent: number;
}

const spacing = 3.4;

// Depth is a fact from the call graph. The angle inside a layer only follows
// the callers above it, so related functions sit near each other.
export function callSpace(
  functions: FunctionInfo[],
  edges: GraphEdge[],
  root: string | null,
): CallSpace {
  const out = new Map<string, string[]>(),
    into = new Map<string, string[]>();
  const known = new Set<string>(functions.map((f) => f.address));
  for (const { source, target } of edges) {
    if (!known.has(source) || !known.has(target)) continue;
    (out.get(source) ?? out.set(source, []).get(source)!).push(target);
    (into.get(target) ?? into.set(target, []).get(target)!).push(source);
  }
  const layer = new Map<string, number>();
  const spread = (starts: string[]) => {
    const queue: string[] = [];
    for (const id of starts)
      if (!layer.has(id)) {
        layer.set(id, 0);
        queue.push(id);
      }
    for (let i = 0; i < queue.length; i++)
      for (const next of out.get(queue[i]) ?? [])
        if (!layer.has(next)) {
          layer.set(next, layer.get(queue[i])! + 1);
          queue.push(next);
        }
  };
  if (root && known.has(root)) spread([root]);
  const reached = new Set(layer.keys());
  spread(functions.map((f) => f.address).filter((id) => !into.has(id)));
  // What is left belongs to call cycles nobody outside calls.
  for (const f of functions) spread([f.address]);

  const levels: FunctionInfo[][] = [];
  for (const f of functions) {
    const at = layer.get(f.address)!;
    (levels[at] ??= []).push(f);
  }
  const angle = new Map<string, number>();
  const nodes: SpaceNode[] = [];
  let extent = 1;
  levels.forEach((level, depth) => {
    const wish = (f: FunctionInfo) => {
      const parents = (into.get(f.address) ?? []).filter((p) => angle.has(p));
      if (!parents.length) return null;
      let x = 0,
        y = 0;
      for (const parent of parents) {
        x += Math.cos(angle.get(parent)!);
        y += Math.sin(angle.get(parent)!);
      }
      return Math.atan2(y, x);
    };
    const sorted = level
      .map((f, i) => ({
        f,
        i,
        at: wish(f),
        lead: f.address === root ? 0 : reached.has(f.address) ? 1 : 2,
      }))
      .sort(
        (a, b) => a.lead - b.lead || (a.at ?? 9) - (b.at ?? 9) || a.i - b.i,
      );
    // The entry stands in the middle of its layer.
    const middle = depth === 0 && sorted[0]?.f.address === root;
    const ring = middle ? sorted.slice(1) : sorted;
    const place = (f: FunctionInfo, x: number, z: number) => {
      extent = Math.max(extent, Math.hypot(x, z));
      nodes.push({
        id: f.address,
        fn: f,
        layer: depth,
        reached: reached.has(f.address),
        x,
        y: -depth * spacing * 1.9,
        z,
        radius: f.external
          ? 0.42
          : Math.min(1.35, 0.42 + Math.cbrt(Math.max(1, f.size)) / 17),
      });
    };
    if (middle) {
      angle.set(sorted[0].f.address, 0);
      place(sorted[0].f, 0, 0);
    }
    if (ring.length === 1 && !middle) {
      const at = ring[0].at ?? 0;
      angle.set(ring[0].f.address, at);
      place(ring[0].f, Math.cos(at) * spacing, Math.sin(at) * spacing);
      return;
    }
    // Wide layers fold into concentric rings instead of one enormous circle.
    const rings = Math.max(1, Math.ceil(Math.sqrt(ring.length / 26)));
    const base = Math.max(
      spacing * 1.6,
      (ring.length * spacing) / (2 * Math.PI * rings),
    );
    ring.forEach(({ f }, i) => {
      const at = (i / ring.length) * Math.PI * 2 - Math.PI;
      const radius = base + (i % rings) * spacing;
      angle.set(f.address, at);
      place(f, Math.cos(at) * radius, Math.sin(at) * radius);
    });
  });
  return {
    nodes,
    index: new Map(nodes.map((n, i) => [n.id, i])),
    layers: levels.length,
    extent,
  };
}

export interface ByteMap {
  start: Address;
  end: Address;
  total: number;
  cells: {
    order: number;
    cell_size: number;
    entropy: number[];
    classes: number[];
    class_names: string[];
    ceiling: number;
    sampled: boolean;
  };
  cloud: {
    axis: number;
    points: number[];
    distinct: number;
    shown: number;
    triplets: number;
    bytes_read: number;
    sampled: boolean;
  };
}

// Sixteen consecutive sixteenths of a Hilbert curve are sixteen squares, so a
// zoom step always opens exactly the square that contains the cell.
export function zoomRange(map: ByteMap, cell: number) {
  const start = Number(map.start),
    end = Number(map.end);
  const group = Math.max(1, 4 ** map.cells.order / 16);
  const from = Math.floor(cell / group) * group;
  const low = start + from * map.cells.cell_size,
    high = Math.min(end, low + group * map.cells.cell_size);
  return high - low >= 64 && high - low < end - start
    ? { start: low, end: high }
    : null;
}

export function cellRange(map: ByteMap, cell: number) {
  const start = Number(map.start) + cell * map.cells.cell_size;
  return {
    start,
    end: Math.min(Number(map.end), start + map.cells.cell_size),
  };
}

export function cellSections(map: ByteMap, sections: Section[]) {
  const spans = sections
    .map((s, i) => ({
      i,
      start: Number(BigInt(s.offset)),
      end: Number(BigInt(s.offset)) + s.file_size,
    }))
    .filter((s) => s.end > s.start);
  return map.cells.entropy.map((_, cell) => {
    const { start, end } = cellRange(map, cell);
    let best = -1,
      most = 0;
    for (const span of spans) {
      const shared = Math.min(end, span.end) - Math.max(start, span.start);
      if (shared > most) {
        most = shared;
        best = span.i;
      }
    }
    return best;
  });
}

export const cellPlace = (map: ByteMap, cell: number) => {
  const [x, y] = hilbert(map.cells.order, cell);
  const middle = (2 ** map.cells.order - 1) / 2;
  return { x: x - middle, z: y - middle };
};

// Bins that uniformly random bytes of the same length would occupy.
export function evenness(cloud: ByteMap["cloud"]) {
  const bins = cloud.axis ** 3;
  const expected = bins * -Math.expm1(cloud.triplets * Math.log1p(-1 / bins));
  return expected > 0 ? Math.min(1, cloud.distinct / expected) : 0;
}
