import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Compass, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import { hasListings, openFunction } from "../lib/navigation";
import type { Address, BinaryInfo } from "../lib/types";
import { Loading } from "../ui/Common";

interface TriageReport {
  functions: {
    address: Address;
    name: string;
    size: number;
    callers: number;
    score: number;
    reasons: { text: string; address: Address | null }[];
  }[];
  constants: {
    name: string;
    family: string;
    kind: "table" | "operand";
    offset: Address | null;
    address: Address | null;
    section: string | null;
    size: number;
    byte_order: string | null;
    value?: string;
    function_address: Address | null;
    function_name: string | null;
  }[];
  capabilities: {
    name: string;
    imports: { name: string; address: Address }[];
  }[];
  strings: {
    value: string;
    offset: Address;
    address: Address | null;
    encoding: string;
    kind: string;
  }[];
  scanned: number;
  total: number;
  method: string;
}

export function Triage({ binary }: { binary: BinaryInfo }) {
  const [all, showAll] = useState(false);
  const navigate = useWorkspace((s) => s.navigate);
  const showPane = useWorkspace((s) => s.showPane);
  const set = useWorkspace((s) => s.set);
  const query = useQuery({
    queryKey: ["triage", binary.id, binary.status],
    queryFn: ({ signal }) =>
      api<TriageReport>(`/binaries/${binary.id}/triage`, { signal }),
    enabled: hasListings(binary),
    staleTime: Infinity,
    retry: false,
  });
  if (!hasListings(binary)) return null;
  const report = query.data;
  const rows = report?.functions.slice(0, all ? 12 : 5) ?? [];
  const most = Math.max(1, ...(report?.functions.map((f) => f.score) ?? []));
  const openAt = (address: Address | null, offset: Address | null) => {
    set({ address, selectedOp: null, inspection: null });
    showPane("hex", offset ? { offset } : undefined);
  };
  return (
    <section className="overview-section triage" aria-label="Where to start">
      <div className="section-heading">
        <h2>
          <Compass size={15} /> Where to start
        </h2>
        {report && (
          <span title={report.method}>
            {report.scanned} of {report.total} functions read · local heuristic
          </span>
        )}
      </div>
      {query.isPending ? (
        <Loading>Reading functions, constants and strings…</Loading>
      ) : query.isError ? (
        <p className="muted">
          {query.error.message}{" "}
          <button className="text-link" onClick={() => query.refetch()}>
            <RotateCcw size={13} /> Retry
          </button>
        </p>
      ) : (
        <>
          {rows.length ? (
            <ol className="triage-list">
              {rows.map((fn) => (
                <li key={fn.address}>
                  <button
                    className="triage-name"
                    data-peek={fn.address}
                    onClick={() => openFunction(binary, fn.address, fn.name)}
                  >
                    <strong>{fn.name}</strong>
                    <code>{fn.address}</code>
                  </button>
                  <span className="triage-reasons">
                    {fn.reasons.map((reason) =>
                      reason.address ? (
                        <button
                          key={reason.text}
                          title={`Open at ${reason.address}`}
                          onClick={() =>
                            navigate(fn.address, { address: reason.address })
                          }
                        >
                          {reason.text}
                        </button>
                      ) : (
                        <span key={reason.text}>{reason.text}</span>
                      ),
                    )}
                  </span>
                  <i
                    className="triage-weight"
                    title="Relative weight of the reasons. Not a probability."
                    style={{ "--weight": fn.score / most } as never}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">
              No function stands out by calls, loops, constants or strings.
            </p>
          )}
          {report && report.functions.length > 5 && (
            <button className="text-link" onClick={() => showAll(!all)}>
              {all ? "Show fewer" : `Show all ${report.functions.length}`}
            </button>
          )}
          {!!report?.constants.length && (
            <div className="triage-group">
              <h3>Known constants</h3>
              <ul>
                {report.constants.map((c, i) => (
                  <li key={i}>
                    <button
                      onClick={() =>
                        c.function_address
                          ? navigate(c.function_address, { address: c.address })
                          : openAt(c.address, c.offset)
                      }
                    >
                      <strong>{c.name}</strong>
                      <small>
                        {c.kind === "table"
                          ? `${c.size} byte table in ${c.section || "the file"}`
                          : `${c.value} in ${c.function_name}`}
                      </small>
                      <ArrowUpRight size={13} />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted">
                A match shows the constant is present. It does not prove the
                algorithm runs.
              </p>
            </div>
          )}
          {!!report?.capabilities.length && (
            <div className="triage-group">
              <h3>Imports by purpose</h3>
              <dl>
                {report.capabilities.map((c) => (
                  <div key={c.name}>
                    <dt>{c.name}</dt>
                    <dd>
                      {c.imports.map((i) => (
                        <button
                          key={i.name}
                          title={`Find calls to ${i.name}`}
                          onClick={() =>
                            set({
                              palette: true,
                              searchPreset: {
                                scope: "instruction",
                                text: i.name,
                              },
                            })
                          }
                        >
                          {i.name}
                        </button>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {!!report?.strings.length && (
            <div className="triage-group">
              <h3>Strings worth a look</h3>
              <ul>
                {report.strings.map((s) => (
                  <li key={s.offset}>
                    <button
                      onClick={() =>
                        s.address
                          ? set({
                              palette: true,
                              searchPreset: {
                                scope: "references",
                                text: s.address,
                              },
                            })
                          : openAt(null, s.offset)
                      }
                    >
                      <code>{s.value}</code>
                      <small>{s.kind}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
