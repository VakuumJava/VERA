import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitCompareArrows, Upload } from "lucide-react";
import { api } from "../lib/api";
import { useBinary, useProject } from "../lib/queries";
import { hasListings } from "../lib/navigation";
import { useWorkspace } from "../lib/store";
import { Empty, ErrorState, Loading } from "../ui/Common";
import type { Comparison } from "./types";
import { Results } from "./Results";

export function Compare({ onImport }: { onImport: () => void }) {
  const project = useProject().data;
  const left = useBinary().data;
  const [chosen, choose] = useState<string | null>(
    () => useWorkspace.getState().compareWith,
  );
  useEffect(() => useWorkspace.getState().set({ compareWith: null }), []);
  const others = (project?.binaries ?? []).filter((b) => b.id !== left?.id);
  const right = others.find((b) => b.id === chosen) ?? others[0];
  const busy = ["importing", "analyzing"].includes(right?.status ?? "");
  const query = useQuery({
    queryKey: ["compare", left?.id, right?.id, right?.status],
    queryFn: ({ signal }) =>
      api<Comparison>(`/binaries/${left!.id}/compare`, {
        method: "POST",
        body: JSON.stringify({ other_id: right!.id }),
        signal,
      }),
    enabled: hasListings(left) && !!right && !busy,
    staleTime: Infinity,
    retry: false,
  });
  if (!left)
    return (
      <Empty title="Open a binary to compare">
        Choose a file in this project first, then a second version of it.
      </Empty>
    );
  if (!right)
    return (
      <Empty
        title="Add a second version"
        action={
          <button className="primary" onClick={onImport}>
            <Upload size={15} /> Import binary
          </button>
        }
      >
        VERA matches functions between two files in one project and shows what
        changed in the code.
      </Empty>
    );
  return (
    <div className="compare">
      <header className="compare-head">
        <h1>
          <GitCompareArrows size={19} /> Compare
        </h1>
        <span className="compare-file">
          <small>Before</small>
          <strong>{left.name}</strong>
        </span>
        <label className="compare-file">
          <small>After</small>
          <select
            aria-label="Compare with"
            value={right.id}
            onChange={(e) => choose(e.target.value)}
          >
            {others.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <button
          title="Make the second file the first one"
          onClick={() => {
            const state = useWorkspace.getState();
            choose(left.id);
            state.selectBinary(right.id);
            state.set({ view: "compare" });
          }}
        >
          Swap
        </button>
      </header>
      {!hasListings(left) ? (
        <Loading>Waiting for {left.name} to finish indexing…</Loading>
      ) : busy ? (
        <Loading>Waiting for {right.name} to finish indexing…</Loading>
      ) : query.isPending ? (
        <Loading>Matching functions…</Loading>
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <Results
          key={right.id}
          data={query.data}
          left={left.id}
          right={right.id}
        />
      )}
    </div>
  );
}
