import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Pipeline, PipelineResult } from "../lib/types";
import { LatestRequest } from "./pipelineDraft";

type Outcome =
  | { kind: "idle" | "running" | "cancelled" }
  | { kind: "done"; result: PipelineResult }
  | { kind: "failed"; error: unknown };

/** Checks the pipeline on demand. Any edit makes an earlier proof void. */
export function useVerification(pipeline: Pipeline) {
  const latest = useRef(new LatestRequest());
  const [last, setLast] = useState<{ of: Pipeline; outcome: Outcome }>();
  const outcome: Outcome =
    last?.of === pipeline ? last.outcome : { kind: "idle" };
  useEffect(() => () => latest.current.cancel(), [pipeline]);

  const verify = async () => {
    const request = latest.current.begin();
    const settle = (next: Outcome) => {
      if (latest.current.accepts(request))
        setLast({ of: pipeline, outcome: next });
    };
    settle({ kind: "running" });
    try {
      const { operations, data, language } = pipeline;
      const result = await api<PipelineResult>("/crypto/run", {
        method: "POST",
        signal: request.signal,
        body: JSON.stringify({ operations, data, language }),
      });
      settle({ kind: "done", result });
    } catch (error) {
      settle({ kind: "failed", error });
    }
  };
  const cancel = () => {
    latest.current.cancel();
    setLast({ of: pipeline, outcome: { kind: "cancelled" } });
  };
  return {
    verify,
    cancel,
    running: outcome.kind === "running",
    cancelled: outcome.kind === "cancelled",
    result: outcome.kind === "done" ? outcome.result : null,
    error: outcome.kind === "failed" ? outcome.error : null,
  };
}
