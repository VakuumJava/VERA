import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Square,
  Wrench,
} from "lucide-react";
import { api } from "../lib/api";
import { openFunction } from "../lib/navigation";
import type { Address, BinaryInfo } from "../lib/types";
import { BusyButton, ErrorState, Status } from "../ui/Common";
import type { Citation, Connection } from "./types";

interface FunctionReview {
  summary: string;
  purpose: string;
  suspicious: string;
  deobfuscation_notes: string[];
  suggested_name: string | null;
  citations: Citation[];
  verification: string;
}

/** What the local passes found, counted. */
interface Evidence {
  simplifications?: number;
  opaque_predicates?: number;
  unreachable_blocks?: number;
  state_machines?: number;
  recover_available?: boolean;
  errors?: string[];
}

interface Finding {
  address: Address;
  name: string;
  size?: number | null;
  evidence: Evidence;
  review?: FunctionReview;
  error?: string;
}

interface Report {
  status: string;
  binary_id: string;
  job_id?: string;
  model?: string;
  finished?: number | null;
  progress: { done: number; total: number };
  scope: { selected: number; total: number; limit: number; failed: number };
  functions: Finding[];
  overview: {
    summary: string;
    themes: string[];
    notable: Address[];
    verification: string;
  } | null;
  errors: { address: string | null; detail: string }[];
  error?: string;
}

const isRunning = (report?: Report | null) =>
  report?.status === "running" || report?.status === "queued";

/** The assistant's first look at the most telling functions of a file. */
export function FileReview({ binary }: { binary: BinaryInfo }) {
  const client = useQueryClient();
  const connection = useQuery({
    queryKey: ["assistant-connection"],
    queryFn: () => api<Connection | null>("/assistant/config"),
  });
  const query = useQuery({
    queryKey: ["review", binary.id],
    queryFn: () => api<Report | null>(`/binaries/${binary.id}/review`),
    retry: false,
    refetchInterval: (q) => (isRunning(q.state.data) ? 2500 : false),
  });
  const report = query.data;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["review", binary.id] });
    void client.invalidateQueries({ queryKey: ["jobs"] });
  };
  const start = useMutation({
    mutationFn: () => api(`/binaries/${binary.id}/review`, { method: "POST" }),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: () => api(`/jobs/${report?.job_id}/cancel`, { method: "POST" }),
    onSuccess: refresh,
  });
  // Without a connection and without an earlier report there is nothing to offer.
  if (connection.isSuccess && !connection.data && query.isSuccess && !report)
    return null;

  const running = isRunning(report);
  const startButton = (label: string) => (
    <BusyButton
      type="button"
      busy={start.isPending}
      disabled={running || !connection.data}
      onClick={() => start.mutate()}
    >
      <RefreshCw size={13} /> {label}
    </BusyButton>
  );
  return (
    <section className="overview-section file-review" aria-label="File review">
      <div className="section-heading">
        <h2>
          <ScanSearch size={15} /> Assistant review
        </h2>
        <span>{report?.model ?? "Not started"}</span>
      </div>
      {query.isError && (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      )}
      {query.isLoading && <p className="muted">Reading the review…</p>}
      {query.isSuccess && !report && (
        <div className="review-empty">
          <p className="muted">
            Sends up to 12 telling functions of this file to{" "}
            {connection.data?.endpoint} and lists what the model says next to
            the locally proven facts.
          </p>
          {startButton("Review this file")}
        </div>
      )}
      {report && (
        <>
          <div className="review-status">
            <Status value={report.status} />
            <span className="muted">
              {report.scope.selected} / {report.scope.total} functions selected
              {report.scope.failed > 0 &&
                ` · ${report.scope.failed} failed locally`}
            </span>
            <div className="review-actions">
              {startButton("Review again")}
              {running && report.job_id && (
                <BusyButton
                  type="button"
                  busy={cancel.isPending}
                  onClick={() => cancel.mutate()}
                >
                  <Square size={12} /> Stop
                </BusyButton>
              )}
            </div>
          </div>
          {running && <Progress {...report.progress} />}
          {report.error && <ErrorState error={report.error} />}
          {report.overview && <Overview binary={binary} report={report} />}
          {report.errors.length > 0 && (
            <ul className="review-errors">
              {report.errors.map(({ address, detail }) => (
                <li key={`${address}:${detail}`}>
                  {address && <code className="addr">{address}</code>} {detail}
                </li>
              ))}
            </ul>
          )}
          {report.functions.length > 0 && (
            <div className="review-findings">
              {report.functions.map((finding) => (
                <FindingRow
                  key={finding.address}
                  binary={binary}
                  finding={finding}
                />
              ))}
            </div>
          )}
        </>
      )}
      {start.isError && <ErrorState error={start.error} />}
      {cancel.isError && <ErrorState error={cancel.error} />}
    </section>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  const percent = total ? Math.round((done / total) * 100) : 5;
  return (
    <div
      className="review-progress"
      role="progressbar"
      aria-label="Review progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div className="review-progress-track">
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="mono">
        {total ? `${done} / ${total}` : "selecting functions"}
      </span>
    </div>
  );
}

function Overview({ binary, report }: { binary: BinaryInfo; report: Report }) {
  const { summary, themes, notable, verification } = report.overview!;
  const nameOf = (address: Address) =>
    report.functions.find((f) => f.address === address)?.name || address;
  return (
    <div className="review-overview">
      <p className="review-summary">{summary}</p>
      {themes.length > 0 && (
        <div className="review-themes">
          {themes.map((theme) => (
            <Pill key={theme}>{theme}</Pill>
          ))}
        </div>
      )}
      {notable.length > 0 && (
        <div className="review-notable">
          <span className="muted">Notable functions</span>
          {notable.map((address) => (
            <button
              key={address}
              type="button"
              className="text-link mono"
              onClick={() => openFunction(binary, address, nameOf(address))}
            >
              {nameOf(address)}
              <ArrowUpRight size={12} />
            </button>
          ))}
        </div>
      )}
      <p className="review-verification">{verification}</p>
    </div>
  );
}

function FindingRow({
  binary,
  finding,
}: {
  binary: BinaryInfo;
  finding: Finding;
}) {
  const { address, review, evidence, error } = finding;
  const name = finding.name || address;
  return (
    <details className={`review-finding ${review ? "" : "is-failed"}`}>
      <summary>
        <span className="review-finding-name">
          <Wrench size={13} />
          <strong>{name}</strong>
          <code className="addr">{address}</code>
        </span>
        <span className="review-finding-tags">
          <Risk level={review?.suspicious} />
          <Facts evidence={evidence} />
        </span>
      </summary>
      <div className="review-finding-body">
        {error && (
          <p className="review-failure">
            The review of this function failed: {error}
          </p>
        )}
        {review && <ReviewText review={review} />}
        {!!evidence.errors?.length && (
          <p className="muted">Local tools: {evidence.errors.join("; ")}</p>
        )}
        <button
          type="button"
          className="text-link"
          onClick={() => openFunction(binary, address, name)}
        >
          Open function <ArrowUpRight size={13} />
        </button>
      </div>
    </details>
  );
}

function ReviewText({ review }: { review: FunctionReview }) {
  const { purpose, suggested_name, deobfuscation_notes, citations } = review;
  return (
    <>
      <p>{review.summary || "No summary returned."}</p>
      {purpose && <p className="muted">Purpose: {purpose}</p>}
      {deobfuscation_notes.length > 0 && (
        <div>
          <span className="eyebrow">Deobfuscation notes</span>
          <ul>
            {deobfuscation_notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      {suggested_name && (
        <p>
          Suggested name: <code className="addr">{suggested_name}</code>
        </p>
      )}
      {citations.length > 0 && (
        <div className="review-citations">
          <span className="eyebrow">Cited addresses</span>
          <div>
            {citations.map(({ address, in_context }) => (
              <span
                key={address}
                className={`review-citation ${in_context ? "" : "is-outside"}`}
                title={
                  in_context
                    ? "Present in the selected function"
                    : "Not matched to an instruction; review"
                }
              >
                <code className="addr">{address}</code>
              </span>
            ))}
          </div>
        </div>
      )}
      <p className="review-verification">{review.verification}</p>
    </>
  );
}

function Pill({ children }: { children: ReactNode }) {
  return <span className="review-pill">{children}</span>;
}

function Risk({ level = "failed" }: { level?: string }) {
  if (level === "failed")
    return <span className="review-risk review-risk--unknown">failed</span>;
  return (
    <span className={`review-risk review-risk--${level}`}>
      <ShieldAlert size={12} /> risk: {level}
    </span>
  );
}

function Facts({ evidence }: { evidence: Evidence }) {
  const counted: [number | undefined, string][] = [
    [evidence.simplifications, "Z3-proven rewrites"],
    [evidence.opaque_predicates, "Z3-proven opaque predicates"],
    [evidence.unreachable_blocks, "Z3-proven unreachable blocks"],
    [evidence.state_machines, "heuristic state machines"],
  ];
  const facts = counted
    .filter(([count]) => count)
    .map(([count, label]) => `${count} ${label}`);
  if (evidence.recover_available) facts.push("reverse recovery available");
  if (!facts.length) return <Pill>No rewrites found</Pill>;
  return (
    <span className="review-pills">
      {facts.map((fact) => (
        <Pill key={fact}>{fact}</Pill>
      ))}
    </span>
  );
}
