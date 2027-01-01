import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { useWorkspace } from "./store";
import { hasListings, indexing } from "./navigation";
import type {
  Address,
  BinaryInfo,
  FunctionDetail,
  FunctionInfo,
  CompactProject,
  Intelligence,
} from "./types";

export function useProject() {
  const id = useWorkspace((s) => s.projectId);
  return useQuery({
    queryKey: ["project", id],
    queryFn: () => api<CompactProject>(`/projects/${id}?compact=true`),
    enabled: !!id,
    staleTime: 30000,
  });
}
// Only the shell owns the interval. Every pane observes the same snapshot.
export function useBinary(poll = false) {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["binary", id],
    staleTime: 30000,
    queryFn: () => api<BinaryInfo>(`/binaries/${id}`),
    enabled: !!id,
    refetchInterval: (q) =>
      poll && ["analyzing", "importing"].includes(q.state.data?.status || "")
        ? 1500
        : false,
  });
}
export function usePrepareBinary() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await api(`/binaries/${id}/analyze`, { method: "POST" });
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 409)) throw error;
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["binary", id] }),
        client.invalidateQueries({ queryKey: ["jobs"] }),
      ]);
    },
  });
}
export function useFunctions() {
  const id = useWorkspace((s) => s.binaryId);
  const b = useBinary();
  const pending = indexing(b.data);
  const query = useQuery({
    queryKey: ["functions", id, b.data?.status],
    staleTime: Infinity,
    queryFn: () => api<FunctionInfo[]>(`/binaries/${id}/functions`),
    enabled: !!id && !!b.data && !pending,
  });
  if (pending) return { ...query, data: undefined, isLoading: true };
  return query;
}
export function useFunction() {
  return useFunctionAt(useWorkspace((s) => s.functionAddress));
}
export function useFunctionAt(address: Address | null) {
  const id = useWorkspace((s) => s.binaryId);
  const binary = useBinary();
  return useQuery({
    queryKey: ["function", id, address],
    queryFn: () => api<FunctionDetail>(`/binaries/${id}/functions/${address}`),
    enabled: !!id && !!address && hasListings(binary.data),
    staleTime: Infinity,
    retry: false,
  });
}
export function useIntelligence(enabled = true) {
  const id = useWorkspace((s) => s.binaryId),
    address = useWorkspace((s) => s.functionAddress);
  const fn = useFunction();
  return useQuery({
    queryKey: ["intelligence", id, address],
    queryFn: () =>
      api<Intelligence>(`/binaries/${id}/functions/${address}/intelligence`),
    enabled: enabled && !!id && !!address && !!fn.data,
    staleTime: Infinity,
    retry: false,
  });
}
