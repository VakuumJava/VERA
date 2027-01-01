import { useMemo, useState } from "react";
import { callRoot, useCallGraph } from "../graph/callGraph";
import { useBinary, useFunctions } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { Address, GraphEdge } from "../lib/types";
import { callSpace, type CallSpace, type SpaceNode } from "./layout";

export interface CallModel {
  space: CallSpace;
  edges: GraphEdge[];
  root: Address | null;
  callers: (id: string) => Address[];
  callees: (id: string) => Address[];
  /** Functions with the most calls in and out come first. */
  busiest: SpaceNode[];
  counts: { reached: number; apart: number; external: number };
  /** Functions without a call path from the entry are left out. */
  folded: boolean;
}

/** More functions without a path than this would bury the ones that have one. */
const CROWD = 400;

/** The call graph arranged by distance from the entry. */
export function useCallModel() {
  const graph = useCallGraph();
  const functions = useFunctions().data;
  const entry = useBinary().data?.metadata?.entrypoint;
  const wanted = useWorkspace((s) => s.space.focus ?? s.functionAddress);
  // null leaves the choice to the size of the program.
  const [apart, showApart] = useState<boolean | null>(null);

  const whole = useMemo(() => {
    if (!graph.data) return null;
    const names = new Map(functions?.map((f) => [f.address, f.name]));
    const { edges } = graph.data;
    const nodes = graph.data.nodes.map((n) => ({
      ...n,
      name: names.get(n.address) ?? n.name,
    }));
    const root = callRoot({ nodes, edges }, entry);
    const space = callSpace(nodes, edges, root);
    const own = space.nodes.filter((n) => !n.fn.external);
    const reached = own.filter((n) => n.reached).length;
    const counts = {
      reached,
      apart: own.length - reached,
      external: space.nodes.length - own.length,
    };
    return { space, root, edges, counts };
  }, [graph.data, functions, entry]);

  const target = whole?.space.nodes[whole.space.index.get(wanted ?? "") ?? -1];
  const folded =
    !!whole &&
    whole.counts.reached > 1 &&
    (apart === null ? whole.counts.apart > CROWD : !apart) &&
    // The function the reader is in always stays visible.
    (!target || target.reached);

  const model = useMemo((): CallModel | null => {
    if (!whole) return null;
    const { root, edges } = whole;
    const reached = whole.space.nodes.filter((n) => n.reached);
    const space = folded
      ? callSpace(
          reached.map((n) => n.fn),
          edges,
          root,
        )
      : whole.space;
    const into = new Map<string, Address[]>(),
      out = new Map<string, Address[]>();
    for (const { source, target } of edges) {
      if (!space.index.has(source) || !space.index.has(target)) continue;
      out.set(source, [...(out.get(source) ?? []), target as Address]);
      into.set(target, [...(into.get(target) ?? []), source as Address]);
    }
    const callers = (id: string) => into.get(id) ?? [];
    const callees = (id: string) => out.get(id) ?? [];
    const calls = ({ id }: SpaceNode) =>
      callers(id).length + callees(id).length;
    const busiest = [...space.nodes].sort((a, b) => calls(b) - calls(a));
    return { ...whole, space, callers, callees, busiest, folded };
  }, [whole, folded]);
  return { graph, model, showApart };
}
