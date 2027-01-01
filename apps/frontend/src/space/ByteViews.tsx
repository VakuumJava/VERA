import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useBinary } from "../lib/queries";
import { offsetLabel } from "../hex/hexdata";
import { ErrorState, Loading } from "../ui/Common";
import { type ByteMap } from "./layout";
import { Cloud } from "./Cloud";
import { Relief } from "./Relief";
import type { Span } from "./byteParts";

/** The bytes of a file, or of one part of it, in three dimensions. */
export function ByteViews({ mode }: { mode: "relief" | "cloud" }) {
  const binary = useBinary().data;
  const [trail, setTrail] = useState<Span[]>([]);
  useEffect(() => setTrail([]), [binary?.id]);
  const span = trail.at(-1);
  const query = useQuery({
    queryKey: ["bytemap", binary?.id, span?.start ?? 0, span?.end ?? null],
    queryFn: ({ signal }) =>
      api<ByteMap>(
        `/binaries/${binary!.id}/bytemap${span ? `?start=${offsetLabel(span.start)}&end=${offsetLabel(span.end)}` : ""}`,
        { signal },
      ),
    enabled: !!binary,
    staleTime: Infinity,
    retry: false,
    placeholderData: keepPreviousData,
  });
  if (!binary || query.isPending) return <Loading>Measuring bytes…</Loading>;
  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        retry={() => {
          if (trail.length) setTrail(trail.slice(0, -1));
          else void query.refetch();
        }}
      />
    );
  const shared = {
    map: query.data,
    binary,
    trail,
    setTrail,
    busy: query.isPlaceholderData,
  };
  return mode === "relief" ? <Relief {...shared} /> : <Cloud {...shared} />;
}
