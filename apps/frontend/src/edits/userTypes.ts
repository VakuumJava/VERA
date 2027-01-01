import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { client } from "../lib/client";
import { useWorkspace } from "../lib/store";
import type { Address } from "../lib/types";
import { useUndo } from "./undo";

export interface VariableType {
  type: string;
  where?: string | null;
}
export interface UserTypes {
  declarations: string;
  functions: Record<Address, string>;
  variables: Record<Address, Record<string, VariableType>>;
}
export const noTypes: UserTypes = {
  declarations: "",
  functions: {},
  variables: {},
};

export function useTypes() {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["types", id],
    queryFn: () => api<UserTypes>(`/binaries/${id}/types`),
    enabled: !!id,
    staleTime: Infinity,
  });
}

async function store(id: string, types: UserTypes) {
  const answer = await api<{ types: UserTypes; notes: string[] }>(
    `/binaries/${id}/types`,
    { method: "PUT", body: JSON.stringify(types) },
  );
  client.setQueryData(["types", id], answer.types);
  // Value ids belong to one listing. A listing under other types has new ones.
  const state = useWorkspace.getState();
  if (state.binaryId === id)
    state.set({ inspection: null, selectedOp: null, slice: null });
  await Promise.all(
    ["function", "functions", "intelligence"].map((key) =>
      client.invalidateQueries({ queryKey: [key, id] }),
    ),
  );
  return answer;
}

// IDA checks the whole set, so a rejected type leaves the saved ones in place.
export async function saveTypes(
  change: (types: UserTypes) => UserTypes,
  label: string,
) {
  const id = useWorkspace.getState().binaryId;
  if (!id) throw new Error("Open a binary first.");
  const before = await api<UserTypes>(`/binaries/${id}/types`);
  const after = change(structuredClone(before));
  const answer = await store(id, after);
  useUndo.getState().push({
    label,
    undo: () => store(id, before),
    redo: () => store(id, after),
  });
  return answer.notes;
}
