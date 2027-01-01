import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  Circle,
  CircleCheck,
  X,
  Clock,
  LoaderCircle,
} from "lucide-react";
import { api, bytes } from "../lib/api";
import { usePrepareBinary } from "../lib/queries";
import type { BinaryInfo, Job } from "../lib/types";
import { useWorkspace } from "../lib/store";
import { ErrorState, Status, Loading, Owl } from "../ui/Common";

function useJobs(poll = false) {
  return useQuery({
    queryKey: ["jobs"],
    queryFn: () => api<Job[]>("/jobs"),
    refetchInterval: (q) =>
      poll ||
      q.state.data?.some((j) => ["running", "queued"].includes(j.status))
        ? 3000
        : false,
  });
}

function Elapsed({ created }: { created: number }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.floor(now / 1000 - created));
  return (
    <time aria-label="Time since import">
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </time>
  );
}

export function IndexingStatus({
  id,
  binary,
  onLogs,
}: {
  id: string;
  binary?: BinaryInfo;
  onLogs: () => void;
}) {
  const query = useJobs(true);
  const { mutate: prepare, error } = usePrepareBinary();
  const requested = useRef(false);
  useEffect(() => {
    if (binary?.needs_preparation && !requested.current) {
      requested.current = true;
      prepare(id);
    }
  }, [binary?.needs_preparation, id, prepare]);
  const client = useQueryClient();
  const job = query.data?.find(
    (j) =>
      j.binary_id === id &&
      j.kind === "static" &&
      ["queued", "running"].includes(j.status),
  );
  const set = useWorkspace((s) => s.set);
  const cancel = useMutation({
    mutationFn: (jobId: string) =>
      api(`/jobs/${jobId}/cancel`, { method: "POST" }),
    onSuccess: () => {
      const current = useWorkspace.getState();
      if (current.pendingFunction?.binaryId === id)
        current.showPane("overview");
    },
    onError: (e) => set({ notice: e.message }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["binary", id] });
      void client.invalidateQueries({ queryKey: ["jobs"] });
    },
  });
  const details = job?.details;
  const step = details
    ? details.done === details.total
      ? 3
      : 2
    : (job?.progress ?? 0) >= 25
      ? 1
      : 0;
  const phases = [
    "Inspect file",
    "Analyze in IDA",
    "Decompile functions",
    "Save search index",
  ];
  if (error) return <ErrorState error={error} retry={() => prepare(id)} />;
  return (
    <section className="indexing-status" aria-label="Preparing binary">
      <div className="prepare-body">
        <header>
          <Owl state="working" size={56} />
          <div>
            <h1 title={binary?.name}>{binary?.name ?? "Opening file…"}</h1>
            <span>Static analysis{binary && " · " + bytes(binary.size)}</span>
          </div>
          {job && <Elapsed created={job.created} />}
        </header>
        <div className="prepare-caption">
          <span role="status">
            {details && step === 2
              ? `Decompiling ${details.done.toLocaleString()} / ${details.total.toLocaleString()}`
              : (job?.message ?? "Checking saved analysis…")}
          </span>
          {job && <strong>Overall {job.progress}%</strong>}
        </div>
        <progress
          aria-label="Analysis progress"
          max={100}
          value={job?.progress}
        />
        <ol>
          {phases.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? "step" : undefined}
              className={i < step ? "finished" : ""}
            >
              {i < step ? (
                <Check size={15} />
              ) : i === step ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <Circle size={12} />
              )}
              {label}
              {i === 2 && details?.current && (
                <code title={details.current}>{details.current}</code>
              )}
            </li>
          ))}
        </ol>
        <p>
          {details && (details.reused > 0 || details.failed > 0)
            ? `${details.reused.toLocaleString()} cached · ${details.failed.toLocaleString()} failed`
            : "The workspace opens after the last function is processed."}
        </p>
        <footer>
          <button
            onClick={onLogs}
            aria-label="View indexing details"
            title="View analysis logs"
          >
            <BookOpen size={15} />
            Analysis logs
          </button>
          {job && (
            <button
              disabled={cancel.isPending || cancel.isSuccess}
              className="stop-index"
              aria-label="Cancel indexing"
              title="Cancel analysis and keep completed listings for retry"
              onClick={() => cancel.mutate(job.id)}
            >
              <X size={15} />
              {cancel.isPending || cancel.isSuccess ? "Cancelling…" : "Cancel"}
            </button>
          )}
        </footer>
      </div>
    </section>
  );
}

export function Jobs() {
  const client = useQueryClient(),
    state = useWorkspace();
  const query = useJobs();
  const jobs = query.data || [];
  return (
    <div className="jobs-pane scroll-pane">
      {query.isPending ? (
        <Loading>Reading analysis events…</Loading>
      ) : query.isError ? (
        <ErrorState error={query.error} />
      ) : jobs.length ? (
        jobs.map((job) => (
          <div className="job-row" key={job.id}>
            <time>
              {new Date(job.created * 1000).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </time>
            <Status value={job.status} />
            <span className="job-message">{job.message}</span>
            {["running", "queued"].includes(job.status) ? (
              <>
                <progress value={job.progress} max={100} />
                <button
                  className="icon-button"
                  aria-label="Cancel analysis job"
                  onClick={() => {
                    void api(`/jobs/${job.id}/cancel`, { method: "POST" })
                      .then(() =>
                        client.invalidateQueries({ queryKey: ["jobs"] }),
                      )
                      .catch((e) => state.set({ notice: e.message }));
                  }}
                >
                  <X size={14} />
                </button>
              </>
            ) : job.status === "complete" ? (
              <CircleCheck size={14} className="success" />
            ) : (
              <Clock size={14} />
            )}
          </div>
        ))
      ) : (
        <div className="logs-empty">
          <span className="mono">VERA</span>
          <span>Analysis log is empty. Import a binary to start a job.</span>
        </div>
      )}
    </div>
  );
}
