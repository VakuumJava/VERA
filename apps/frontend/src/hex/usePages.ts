import { useQueries, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { parseBytes } from "./hexdata";

export const PAGE = 4096;

/** Loads the file in pages and keeps the ones that cover `offsets`. */
export function usePages(binaryId: string, offsets: number[]) {
  const client = useQueryClient();
  const query = (page: number) => ({
    queryKey: ["hex-page", binaryId, page],
    queryFn: () =>
      api<{ bytes: string }>(
        `/binaries/${binaryId}/hex?length=${PAGE}&offset=${page * PAGE}`,
      ).then((r) => parseBytes(r.bytes)),
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
  });
  const wanted = [
    ...new Set(offsets.map((offset) => Math.floor(offset / PAGE))),
  ].sort((a, b) => a - b);
  const queries = useQueries({ queries: wanted.map(query) });
  const loaded = new Map(wanted.map((page, i) => [page, queries[i].data]));

  return {
    failed: queries.find((q) => q.error),
    /** Changes whenever another page arrives. */
    version: queries.map((q) => q.dataUpdatedAt).join(),
    byteAt: (offset: number) =>
      loaded.get(Math.floor(offset / PAGE))?.[offset % PAGE],
    slice: (offset: number, length: number) =>
      loaded
        .get(Math.floor(offset / PAGE))
        ?.subarray(offset % PAGE, (offset % PAGE) + length),
    /** Reads both ends inclusively, also far outside the loaded pages. */
    async read(low: number, high: number) {
      const data = new Uint8Array(high - low + 1);
      for (let page = Math.floor(low / PAGE); page * PAGE <= high; page++) {
        const chunk = await client.fetchQuery(query(page));
        const start = Math.max(low, page * PAGE),
          end = Math.min(high + 1, page * PAGE + chunk.length);
        data.set(
          chunk.subarray(start - page * PAGE, end - page * PAGE),
          start - low,
        );
      }
      return data;
    },
  };
}
