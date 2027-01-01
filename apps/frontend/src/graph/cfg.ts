import { isConditional, mnemonicOf } from "../code/asm";
import type { Address, CFG, GraphEdge, Instruction } from "../lib/types";

// Hex-Rays returns block connectivity without branch polarity. Polarity is
// derived from the final instruction and the address order of the blocks. When
// neither successor is the next block the edge stays unlabelled.
export type FlowKind = "taken" | "fallthrough" | "next" | "case";
export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  kind: FlowKind;
  back: boolean;
}
export interface FlowBlock {
  id: string;
  address: Address;
  end: Address;
  instructions: Instruction[];
  entry: boolean;
  exit: boolean;
  // How many loop bodies contain this block. A loop is the natural loop of a
  // back edge found from the entry block.
  depth: number;
  header: boolean;
  reachable: boolean;
}
export interface Flow {
  blocks: FlowBlock[];
  edges: FlowEdge[];
  entry: string | null;
  loops: number;
}

const compare = (a: Address, b: Address) => {
  const left = BigInt(a),
    right = BigInt(b);
  return left < right ? -1 : left > right ? 1 : 0;
};

export function analyzeFlow(cfg: CFG, entryAddress: Address): Flow {
  const ordered = [...cfg.nodes].sort((a, b) => compare(a.address, b.address));
  const known = new Map(ordered.map((node) => [node.id, node]));
  const following = new Map(
    ordered.map((node, i) => [node.id, ordered[i + 1]?.id ?? null]),
  );
  const successors = new Map<string, string[]>();
  for (const { source, target } of cfg.edges) {
    if (!known.has(source) || !known.has(target)) continue;
    const list = successors.get(source) ?? [];
    if (!list.includes(target)) list.push(target);
    successors.set(source, list);
  }
  const entry =
    ordered.find((n) => n.address === entryAddress)?.id ??
    ordered[0]?.id ??
    null;

  // Iterative depth-first walk. A successor still on the current path closes a
  // cycle, so the edge that reaches it is a back edge.
  const seen = new Set<string>();
  const active = new Set<string>();
  const back = new Set<string>();
  const walk = (root: string) => {
    if (seen.has(root)) return;
    const stack = [{ id: root, next: 0 }];
    seen.add(root);
    active.add(root);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const target = successors.get(top.id)?.[top.next++];
      if (target === undefined) {
        active.delete(top.id);
        stack.pop();
      } else if (active.has(target)) back.add(`${top.id}>${target}`);
      else if (!seen.has(target)) {
        seen.add(target);
        active.add(target);
        stack.push({ id: target, next: 0 });
      }
    }
  };
  if (entry !== null) walk(entry);
  const reachable = new Set(seen);
  for (const node of ordered) walk(node.id);

  const predecessors = new Map<string, string[]>();
  for (const [source, targets] of successors)
    for (const target of targets) {
      const list = predecessors.get(target) ?? [];
      list.push(source);
      predecessors.set(target, list);
    }
  const bodies = new Map<string, Set<string>>();
  for (const pair of back) {
    const [source, header] = pair.split(">");
    const body = new Set([header]);
    const queue = [source];
    while (queue.length) {
      const id = queue.pop()!;
      if (body.has(id)) continue;
      body.add(id);
      queue.push(...(predecessors.get(id) ?? []));
    }
    // Reaching the entry without passing the header means the loop has a
    // second way in. Its body is then ambiguous, so only the header is marked.
    const natural = header === entry || !entry || !body.has(entry);
    const known = bodies.get(header) ?? new Set([header]);
    if (natural) for (const id of body) known.add(id);
    bodies.set(header, known);
  }

  const edges: FlowEdge[] = [];
  for (const node of ordered) {
    const targets = successors.get(node.id) ?? [];
    const last = node.instructions.at(-1);
    const conditional = !!last && isConditional(mnemonicOf(last.text));
    const next = following.get(node.id);
    targets.forEach((target) => {
      let kind: FlowKind = "next";
      if (targets.length > 2) kind = "case";
      else if (targets.length === 2 && conditional && next) {
        if (target === next) kind = "fallthrough";
        else if (targets.includes(next)) kind = "taken";
      }
      edges.push({
        id: `${node.id}>${target}`,
        source: node.id,
        target,
        kind,
        back: back.has(`${node.id}>${target}`),
      });
    });
  }
  return {
    entry,
    edges,
    loops: bodies.size,
    blocks: ordered.map((node) => ({
      id: node.id,
      address: node.address,
      end: node.end,
      instructions: node.instructions,
      entry: node.id === entry,
      exit: !(successors.get(node.id)?.length ?? 0),
      depth: [...bodies.values()].filter((body) => body.has(node.id)).length,
      header: bodies.has(node.id),
      reachable: reachable.has(node.id),
    })),
  };
}

// The block that owns an address. Block ends are the last item address.
export function blockAt(blocks: FlowBlock[], address: Address | null) {
  if (!address) return undefined;
  const exact = blocks.find((b) =>
    b.instructions.some((i) => i.address === address),
  );
  if (exact) return exact;
  const value = BigInt(address);
  return blocks.find(
    (b) => value >= BigInt(b.address) && value <= BigInt(b.end),
  );
}

const link = (links: Map<string, string[]>, from: string, to: string) => {
  const list = links.get(from);
  if (list) list.push(to);
  else links.set(from, [to]);
};

export type Direction = "both" | "callers" | "callees";
export interface Neighbourhood {
  // Signed distance: callers are negative, callees positive.
  distance: Map<string, number>;
  edges: GraphEdge[];
  truncated: boolean;
}

export function neighbourhood(
  edges: GraphEdge[],
  root: string,
  depth: number,
  direction: Direction,
  allowed: (id: string) => boolean = () => true,
  limit = 160,
): Neighbourhood {
  const out = new Map<string, string[]>(),
    into = new Map<string, string[]>();
  for (const { source, target } of edges) {
    link(out, source, target);
    link(into, target, source);
  }
  const distance = new Map([[root, 0]]);
  let truncated = false;
  const expand = (links: Map<string, string[]>, sign: 1 | -1) => {
    let ring = [root];
    for (let step = 1; step <= depth && ring.length; step++) {
      const following: string[] = [];
      for (const id of ring)
        for (const other of links.get(id) ?? []) {
          if (distance.has(other) || !allowed(other)) continue;
          if (distance.size >= limit) {
            truncated = true;
            continue;
          }
          distance.set(other, step * sign);
          following.push(other);
        }
      ring = following;
    }
  };
  if (direction !== "callers") expand(out, 1);
  if (direction !== "callees") expand(into, -1);
  return {
    distance,
    truncated,
    edges: edges.filter(
      (e) => distance.has(e.source) && distance.has(e.target),
    ),
  };
}

// Breadth-first, so the first arrival is a shortest chain of direct calls.
export function callPath(edges: GraphEdge[], from: string, to: string) {
  if (from === to) return [from];
  const out = new Map<string, string[]>();
  for (const { source, target } of edges) link(out, source, target);
  const parent = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    for (const target of out.get(queue[i]) ?? []) {
      if (parent.has(target)) continue;
      parent.set(target, queue[i]);
      if (target === to) {
        const path = [to];
        for (let id = parent.get(to); id; id = parent.get(id)) path.unshift(id);
        return path;
      }
      queue.push(target);
    }
  }
  return null;
}
