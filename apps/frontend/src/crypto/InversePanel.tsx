import { ArrowRight, Check, Download, SquareTerminal } from "lucide-react";
import { download } from "../lib/api";
import { pipelineFile, toSolver } from "../lib/solver";
import type { Pipeline, PipelineResult } from "../lib/types";
import { Status } from "../ui/Common";
import { PipelineStages } from "./PipelineStages";
import { labels, usesConstant } from "./steps";

const languages = [
  { key: "python", label: "Python", extension: "py" },
  { key: "c", label: "C", extension: "c" },
  { key: "rust", label: "Rust", extension: "rs" },
] as const;

/** The verified inverse: its steps, both directions on the input and code. */
export function InversePanel({
  pipeline,
  result,
  setLanguage,
}: {
  pipeline: Pipeline;
  result: PipelineResult | null;
  setLanguage: (language: Pipeline["language"]) => void;
}) {
  const save = () => {
    const { extension } = languages.find((l) => l.key === pipeline.language)!;
    if (result) download(`vera_inverse.${extension}`, result.code);
  };
  return (
    <section className="inverse-panel">
      <div className="section-heading">
        <h2>Inverse pipeline</h2>
        {result && <Status value={result.verification.status} />}
      </div>
      {result ? (
        <Proof pipeline={pipeline} result={result} />
      ) : (
        <div className="inverse-empty">
          <p>The inverse will appear here after verification.</p>
          <span className="muted">
            Every step must preserve information. Hashes and non-bijective
            tables cannot be inverted.
          </span>
        </div>
      )}
      <div className="section-heading code-heading">
        <h2>Generated code</h2>
        <select
          aria-label="Generated code language"
          value={pipeline.language}
          onChange={(e) => setLanguage(e.target.value as Pipeline["language"])}
        >
          {languages.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          className="icon-button send-solver"
          title="Open inverse with the forward output in Solver"
          aria-label="Open inverse in Solver"
          disabled={!result}
          onClick={() => result && toSolver(pipelineFile(pipeline, result))}
        >
          <SquareTerminal size={16} />
        </button>
        <button
          className="icon-button"
          aria-label="Download inverse code"
          disabled={!result}
          onClick={save}
        >
          <Download size={15} />
        </button>
      </div>
      <pre className="generated-code">
        {result?.code ||
          "// Verify the pipeline to generate an inverse function."}
      </pre>
    </section>
  );
}

function Proof({
  pipeline,
  result,
}: {
  pipeline: Pipeline;
  result: PipelineResult;
}) {
  const { inverse_operations: steps, verification } = result;
  const proven = verification.proofs.filter((p) => p.method === "Z3").length;
  return (
    <>
      <div className="inverse-steps">
        {steps.map(({ op, value }, i) => (
          <span key={i}>
            <code>
              {labels[op]}
              {usesConstant(op) && ` ${value}`}
            </code>
            {i < steps.length - 1 && <ArrowRight size={14} />}
          </span>
        ))}
      </div>
      <div className="verification">
        <Check size={16} />
        <div>
          <strong>
            Input round-trip {result.input_round_trip ? "passed" : "failed"}
          </strong>
          <p>
            {proven} scalar steps proven with Z3. Table operations are validated
            as bijections.
          </p>
        </div>
      </div>
      <div className="result-bytes">
        <label>Forward applied to input</label>
        <pre>{result.forward || "(empty buffer)"}</pre>
        <label>Inverse applied to input</label>
        <pre>{result.inverse || "(empty buffer)"}</pre>
      </div>
      <p className="scope-note">{verification.scope}</p>
      <PipelineStages
        key={JSON.stringify(pipeline)}
        result={result}
        operations={pipeline.operations}
        input={pipeline.data}
      />
    </>
  );
}
