import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Focus, GitBranch } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { OperationPicker } from "../../code/OperationPicker";
import { useIntelligence } from "../../lib/queries";
import { useWorkspace } from "../../lib/store";
import type { FunctionDetail } from "../../lib/types";
import { BusyButton, ErrorState, Status } from "../../ui/Common";
import { FunctionSummary } from "./FunctionSummary";
import { Parameters } from "./Parameters";
import { useSlice } from "./useSlice";

/** What the analysis knows about the function and how operations depend. */
export function Evidence({ fn }: { fn: FunctionDetail }) {
  const [expanded, expand] = useState(false);
  return (
    <>
      <div className="inspector-section">
        <div className="eyebrow">SELECTED FUNCTION</div>
        <FunctionSummary key={fn.address} fn={fn}>
          <Parameters fn={fn} />
        </FunctionSummary>
      </div>
      <DependencySlice fn={fn} />
      <div className="inspector-section inspector-advanced">
        <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <GitBranch size={15} />
          {expanded ? "Hide observations" : "Analyze operations"}
        </button>
      </div>
      {expanded && <Observations />}
    </>
  );
}

function DependencySlice({ fn }: { fn: FunctionDetail }) {
  const { slice, sliceScope, sliceDepth, selectedOp, set } = useWorkspace(
    useShallow((s) => ({
      slice: s.slice,
      sliceScope: s.sliceScope,
      sliceDepth: s.sliceDepth,
      selectedOp: s.selectedOp,
      set: s.set,
    })),
  );
  const { mutate, cancel, isPending: busy, error } = useSlice();
  const selected = fn.operations.find((o) => o.id === selectedOp);
  return (
    <div className="inspector-section">
      <h3>
        <Focus size={14} /> Dependency slice
      </h3>
      <OperationPicker
        key={fn.address}
        operations={fn.operations}
        disabled={busy}
      />
      <label className="field-label">
        Analysis scope
        <select
          value={sliceScope}
          disabled={busy}
          onChange={(e) =>
            set({ sliceScope: e.target.value as typeof sliceScope })
          }
        >
          <option value="callees">Include called functions</option>
          <option value="function">Current function only</option>
        </select>
      </label>
      {sliceScope === "callees" && (
        <label className="field-label">
          Call depth
          <select
            value={sliceDepth}
            disabled={busy}
            onChange={(e) => set({ sliceDepth: Number(e.target.value) })}
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "level" : "levels"}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && (
        <div className="selected-operation">
          <code>{selected.opcode}</code>
          <span>
            {selected.output
              ? `${selected.output.size * 8}-bit result`
              : "Side effect / control"}
          </span>
        </div>
      )}
      <div className="split-actions">
        <BusyButton
          disabled={!selectedOp}
          busy={busy}
          onClick={() => mutate("backward")}
        >
          <ArrowDownLeft size={13} /> Backward
        </BusyButton>
        <BusyButton
          disabled={!selectedOp}
          busy={busy}
          onClick={() => mutate("forward")}
        >
          <ArrowUpRight size={13} /> Forward
        </BusyButton>
      </div>
      {busy && (
        <button className="text-link" onClick={cancel}>
          Cancel analysis
        </button>
      )}
      {error && error.name !== "AbortError" && <ErrorState error={error} />}
      {slice && (
        <div className="slice-result">
          <strong>
            {slice.included} / {slice.total}
          </strong>
          <span>
            {slice.functions
              ? `nodes across ${slice.functions.length} call contexts`
              : "operations in this local slice"}
          </span>
          <Status value={slice.verification} />
        </div>
      )}
    </div>
  );
}

function Observations() {
  const { data, error, isPending } = useIntelligence(true);
  const selectedOp = useWorkspace((s) => s.selectedOp);
  const findings = data?.findings ?? [];
  return (
    <>
      <div className="inspector-section">
        <h3>
          <GitBranch size={14} /> Observed operations{" "}
          <span className="count">{findings.length}</span>
        </h3>
        {isPending && <p className="muted">Inspecting High P-code…</p>}
        {error && <ErrorState error={error} />}
        {data && !findings.length && (
          <p className="muted">No supported arithmetic operations observed.</p>
        )}
        {findings.map((finding) => (
          <button
            className={`finding ${selectedOp === finding.id ? "selected" : ""}`}
            key={finding.id}
            onClick={() =>
              useWorkspace.setState({
                selectedOp: finding.id,
                address: finding.address,
              })
            }
          >
            <span className="finding-header">
              <strong>{finding.operation}</strong>
              <span>{finding.width}-bit</span>
            </span>
            <span>{finding.explanation}</span>
            <code>{finding.address}</code>
          </button>
        ))}
      </div>
      <div className="inspector-section">
        <h3>Evidence summary</h3>
        <p className="explanation">
          {data?.explanation ||
            "Select an analyzed function to inspect its semantics."}
        </p>
        <div className="provenance">
          IDA Pro / Hex-Rays + Z3
          <br />
          Arithmetic observations do not prove a cryptographic algorithm.
        </div>
      </div>
    </>
  );
}
