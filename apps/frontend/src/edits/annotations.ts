import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { client } from "../lib/client";
import { useWorkspace } from "../lib/store";
import type { Address, Annotation, MarkColor } from "../lib/types";
import { notifyError } from "../lib/notice";
import { useUndo } from "./undo";

export const colors: { id: MarkColor; label: string }[] = [
  { id: "red", label: "Red" },
  { id: "amber", label: "Amber" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
  { id: "violet", label: "Violet" },
];

export function useAnnotations() {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["annotations", id],
    queryFn: () => api<Annotation[]>(`/binaries/${id}/annotations`),
    enabled: !!id,
  });
}

// One function's colour, for lists that draw many rows.
export function useMark(address: Address) {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["annotations", id],
    queryFn: () => api<Annotation[]>(`/binaries/${id}/annotations`),
    enabled: !!id,
    select: (rows) => rows.find((row) => row.address === address)?.color,
  }).data;
}

// Comments and aliases by address, for panes that print many addresses.
export function useNotes() {
  const { data } = useAnnotations();
  return useMemo(
    () => new Map((data ?? []).map((note) => [note.address, note])),
    [data],
  );
}

const plain = (address: Address, row?: Partial<Annotation>): Annotation => ({
  address,
  name: row?.name || null,
  comment: row?.comment ?? "",
  bookmark: !!row?.bookmark,
  color: row?.color ?? null,
});
async function store(id: string, row: Annotation) {
  const saved = await api<Annotation>(`/binaries/${id}/annotations`, {
    method: "PUT",
    body: JSON.stringify(row),
  });
  await Promise.all([
    client.invalidateQueries({ queryKey: ["annotations", id] }),
    client.invalidateQueries({ queryKey: ["functions", id] }),
    client.invalidateQueries({ queryKey: ["function", id] }),
  ]);
  return saved;
}
function describe(before: Annotation, after: Annotation) {
  const at = after.name || before.name || after.address;
  if (before.name !== after.name)
    return after.name ? `rename to ${after.name}` : `original name of ${at}`;
  if (before.comment !== after.comment) return `comment at ${at}`;
  if (before.color !== after.color) return `colour of ${at}`;
  return `bookmark ${at}`;
}

type Change = Partial<Omit<Annotation, "address">>;

// The service replaces a whole row, so a change always starts from the stored
// row. A rename must not erase a comment made in another pane.
export async function annotate(address: Address, change: Change) {
  const id = useWorkspace.getState().binaryId;
  if (!id) throw new Error("Open a binary first.");
  const rows = await api<Annotation[]>(`/binaries/${id}/annotations`);
  const before = plain(
    address,
    rows.find((row) => row.address === address),
  );
  const after = plain(address, { ...before, ...change });
  const saved = await store(id, after);
  if (JSON.stringify(before) !== JSON.stringify(after))
    useUndo.getState().push({
      label: describe(before, after),
      undo: () => store(id, before),
      redo: () => store(id, after),
    });
  return saved;
}

export function useAnnotate() {
  return useMutation({
    mutationFn: ({ address, change }: { address: Address; change: Change }) =>
      annotate(address, change),
    onError: notifyError,
  });
}
