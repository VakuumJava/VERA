import { useQuery } from "@tanstack/react-query";
import {
  Cpu,
  RefreshCw,
  CheckCircle2,
  CircleDashed,
  Unplug,
} from "lucide-react";
import { api } from "../lib/api";
import type { Engine } from "../lib/types";
import { BusyButton, ErrorState, Loading, Status } from "../ui/Common";

// An installed engine needs no installation advice, only what to do next.
const next: Record<string, string> = {
  gdb: "Choose local execution explicitly in Debugger.",
};
export function Engines() {
  const query = useQuery({
    queryKey: ["engines"],
    queryFn: () => api<Engine[]>("/engines"),
  });
  return (
    <div className="engines-page scroll-pane">
      <div className="page-heading">
        <div>
          <span className="eyebrow">ENGINE MANAGEMENT</span>
          <h1>
            <Cpu size={23} /> Analysis engines
          </h1>
          <p>Installed capabilities and integration status on this machine.</p>
        </div>
        <BusyButton busy={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={14} /> Check engines
        </BusyButton>
      </div>
      {query.isPending ? (
        <Loading>Checking engine installations…</Loading>
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <div className="engine-list">
          {query.data?.map((e) => (
            <div className="engine-row" key={e.id}>
              <div className={`engine-icon ${e.status}`}>
                {e.status === "available" ? (
                  <CheckCircle2 size={20} />
                ) : e.status === "planned" ? (
                  <CircleDashed size={20} />
                ) : (
                  <Unplug size={20} />
                )}
              </div>
              <div>
                <h2>
                  {e.name}
                  <span className="mono">{e.version || ""}</span>
                </h2>
                {e.capabilities.length > 0 && (
                  <div className="engine-capabilities">
                    {e.capabilities.join(" · ")}
                  </div>
                )}
                {(e.status !== "available" || next[e.id]) && (
                  <p>{e.status === "available" ? next[e.id] : e.install}</p>
                )}
              </div>
              <Status value={e.status} />
            </div>
          ))}
        </div>
      )}
      <div className="engine-footnote">
        Availability confirms installation. Runtime failures appear with the
        affected job. Planned adapters do not advertise executable capabilities.
      </div>
    </div>
  );
}
