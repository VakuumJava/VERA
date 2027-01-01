import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import type { Address, FunctionInfo, GraphEdge } from "../lib/types";

export interface CallGraph {
  nodes: FunctionInfo[];
  edges: GraphEdge[];
}

/** Direct calls of the whole file, as IDA found them. */
export function useCallGraph() {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["callgraph", id],
    queryFn: () => api<CallGraph>(`/binaries/${id}/callgraph`),
    enabled: !!id,
    retry: false,
    staleTime: Infinity,
  });
}

/** The program entry symbol when it exists, otherwise a root with callees. */
export function callRoot(
  { nodes, edges }: CallGraph,
  entry?: Address,
): Address | null {
  const main = nodes.find((n) =>
    /^_?(?:w?main|w?WinMain)$/.test(n.original_name ?? n.name),
  );
  const root =
    main ??
    nodes.find((n) => n.address === entry) ??
    nodes.find((n) => edges.some((e) => e.source === n.address)) ??
    nodes[0];
  return root?.address ?? null;
}
