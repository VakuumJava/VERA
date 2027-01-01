import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Address, Pipeline } from "../lib/types";
import { useWorkspace } from "../lib/store";
import { BusyButton, ErrorState } from "../ui/Common";
import { LatestRequest } from "./pipelineDraft";

type SourceResult = {
  status: "matched" | "changed";
  binary_id: string;
  function_address: Address;
  function_name: string;
  operation_id: string | null;
  explanation: string;
  mapping_verification: { status: string; scope: string } | null;
  evidence: { address: Address; opcode: string }[];
};
export function PipelineSource({
  projectId,
  pipeline,
}: {
  projectId: string;
  pipeline: Pipeline;
}) {
  const [response, setResponse] = useState<{
    recipe: Pipeline;
    value: SourceResult;
  } | null>(null);
  const result = response?.recipe === pipeline ? response.value : null;
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(new LatestRequest());
  const current = useRef(pipeline);
  current.current = pipeline;
  useEffect(() => {
    latest.current.cancel();
    setResponse(null);
    setError(null);
    setBusy(false);
    return () => latest.current.cancel();
  }, [pipeline, projectId]);
  const origin = pipeline.origin;
  if (!origin) return null;
  async function verify() {
    const controller = latest.current.begin(),
      captured = pipeline;
    setBusy(true);
    setError(null);
    setResponse(null);
    try {
      const response = await api<SourceResult>(
        `/projects/${projectId}/pipeline-source`,
        {
          method: "POST",
          body: JSON.stringify(captured),
          signal: controller.signal,
        },
      );
      if (latest.current.accepts(controller) && current.current === captured)
        setResponse({ recipe: captured, value: response });
    } catch (e) {
      if (latest.current.accepts(controller)) setError(e);
    } finally {
      if (latest.current.accepts(controller)) setBusy(false);
    }
  }
  return (
    <section className="pipeline-source" aria-label="Recorded binary source">
      <div className="section-heading">
        <h2>Binary source</h2>
        <div className="buffer-actions">
          <BusyButton busy={busy} onClick={() => void verify()}>
            Recheck source
          </BusyButton>
          {busy && (
            <button
              onClick={() => {
                latest.current.cancel();
                setBusy(false);
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
      <p>
        <strong className="mono">{origin.function_name}</strong> ·{" "}
        <code>{origin.function_address}</code> · {origin.binary_name}
      </p>
      <p className="muted">
        {result?.explanation ??
          "Source reference retained. Recheck to establish whether the current recipe still matches this binary."}
      </p>
      {result?.mapping_verification && (
        <p className="scope-note">{result.mapping_verification.scope}</p>
      )}
      {!!error && <ErrorState error={error} />}
      {result && (
        <button
          onClick={() => {
            const state = useWorkspace.getState();
            state.selectBinary(result.binary_id);
            state.navigate(result.function_address);
            const evidence = result.evidence.find(
              (e) =>
                e.opcode === (origin.kind === "buffer" ? "STORE" : "RETURN"),
            );
            state.set({
              mode: "RAW",
              selectedOp: result.operation_id,
              address: evidence?.address ?? result.function_address,
            });
          }}
        >
          Open source function
        </button>
      )}
      <details>
        <summary>Binary identity</summary>
        <p className="mono">SHA-256 · {origin.binary_sha256}</p>
        <p className="muted">
          Imported references are untrusted. Verification is recomputed locally;
          saved projects do not carry trusted proof badges.
        </p>
      </details>
    </section>
  );
}
