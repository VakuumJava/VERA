import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { client } from "../lib/client";
import { hex } from "../hex/hexdata";
import { useWorkspace } from "../lib/store";
import type { Address } from "../lib/types";
import { useUndo } from "./undo";

// Consecutive changed bytes. The original file is never written; the service
// keeps these beside it.
export interface PatchRun {
  offset: Address;
  address: Address | null;
  section: string | null;
  length: number;
  original: string;
  bytes: string;
}
export interface Edit {
  offset: number;
  bytes: Uint8Array;
}
interface Answer {
  items: PatchRun[];
  previous: { offset: Address; bytes: string }[];
}
export const toHex = (data: ArrayLike<number>) =>
  Array.from(data, (b) => hex(b, 2)).join("");

export function usePatches() {
  const id = useWorkspace((s) => s.binaryId);
  return useQuery({
    queryKey: ["patches", id],
    queryFn: () => api<{ items: PatchRun[] }>(`/binaries/${id}/patches`),
    enabled: !!id,
    staleTime: Infinity,
    select: (data) => data.items,
  });
}

// Changed bytes by file offset, for rows that paint single bytes.
export function patchedBytes(items: PatchRun[] = []) {
  const bytes = new Map<number, number>();
  for (const run of items) {
    const start = Number(run.offset);
    for (let i = 0; i < run.length; i++)
      bytes.set(start + i, parseInt(run.bytes.slice(i * 2, i * 2 + 2), 16));
  }
  return bytes;
}
export function usePatchedBytes() {
  const { data } = usePatches();
  return useMemo(() => patchedBytes(data), [data]);
}

async function send(id: string, edits: { offset: string; bytes: string }[]) {
  const answer = await api<Answer>(`/binaries/${id}/patches`, {
    method: "POST",
    body: JSON.stringify({ edits }),
  });
  client.setQueryData(["patches", id], { items: answer.items });
  void client.invalidateQueries({ queryKey: ["patched", id] });
  return answer;
}

export async function patch(edits: Edit[], label: string) {
  const id = useWorkspace.getState().binaryId;
  if (!id) throw new Error("Open a binary first.");
  const body = edits.map((edit) => ({
    offset: `0x${edit.offset.toString(16)}`,
    bytes: toHex(edit.bytes),
  }));
  const { previous } = await send(id, body);
  useUndo.getState().push({
    label,
    undo: () => send(id, previous),
    redo: () => send(id, body),
  });
}

export const revert = (runs: Pick<PatchRun, "offset" | "original">[]) =>
  patch(
    runs.map((run) => ({
      offset: Number(run.offset),
      bytes: Uint8Array.from(run.original.match(/../g) ?? [], (b) =>
        parseInt(b, 16),
      ),
    })),
    runs.length === 1 ? `original bytes at ${runs[0].offset}` : "all originals",
  );

// Hex pairs from a clipboard: "48 8b", "488b", "0x48, 0x8b" or "\x48\x8b".
export function pastedBytes(text: string) {
  const plain = text.replace(/\\x|0x|[\s,;{}[\]]/gi, "");
  if (!plain || plain.length % 2 || !/^[0-9a-f]+$/i.test(plain)) return null;
  return Uint8Array.from(plain.match(/../g)!, (pair) => parseInt(pair, 16));
}

export interface CodeRow {
  address: Address;
  bytes: string;
  text: string;
}
export interface CodeChange {
  bytes: string;
  replaces: CodeRow[];
  listing: CodeRow[];
  padding: number;
}
export interface CodeOptions {
  address: Address;
  offset: Address;
  current: CodeRow;
  options: (CodeChange & { id: string; label: string })[];
}
export interface PatchedGroup {
  after: Address;
  replaces: Address[];
  listing: CodeRow[];
}

// Code decoded from the changed bytes of the open function. The analysis still
// describes the original file.
export function usePatchedCode(address: Address | null) {
  const id = useWorkspace((s) => s.binaryId);
  const { data: runs } = usePatches();
  return useQuery({
    queryKey: ["patched", id, address, runs?.map((r) => r.offset + r.bytes)],
    queryFn: () =>
      api<{ groups: PatchedGroup[] }>(
        `/binaries/${id}/functions/${address}/patched`,
      ),
    enabled: !!id && !!address && !!runs?.length,
    staleTime: Infinity,
    retry: false,
    select: (data) => data.groups,
  }).data;
}
