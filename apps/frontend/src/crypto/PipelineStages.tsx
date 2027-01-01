import { useState } from "react";
import type { PipelineResult, Transform } from "../lib/types";

export function PipelineStages({
  result,
  operations,
  input,
}: {
  result: PipelineResult;
  operations: Transform[];
  input: string;
}) {
  const [direction, setDirection] = useState<"forward" | "inverse">("forward");
  const values =
    direction === "forward" ? result.stages : result.inverse_stages;
  const steps =
    direction === "forward" ? operations : result.inverse_operations;
  return (
    <details className="pipeline-stage-results">
      <summary>Intermediate bytes · {values.length} stages</summary>
      <div className="segmented" role="group" aria-label="Stage direction">
        <button
          aria-pressed={direction === "forward"}
          onClick={() => setDirection("forward")}
        >
          Forward
        </button>
        <button
          aria-pressed={direction === "inverse"}
          onClick={() => setDirection("inverse")}
        >
          Inverse
        </button>
      </div>
      <p className="muted">
        Both directions start from the entered input bytes. Previews show up to
        128 bytes.
      </p>
      <ol>
        <li>
          <span>Input</span>
          <code>
            {input.replace(/\s/g, "").slice(0, 256) || "(empty buffer)"}
          </code>
        </li>
        {values.map((hex, i) => (
          <li key={i}>
            <span>
              {i + 1}. {steps[i].op.toUpperCase()}
            </span>
            <code>
              {hex.slice(0, 256) || "(empty buffer)"}
              {hex.length > 256 ? "…" : ""}
            </code>
          </li>
        ))}
      </ol>
    </details>
  );
}
