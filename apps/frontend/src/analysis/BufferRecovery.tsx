import { useEffect, useRef, useState } from "react";
import { ArrowRight, ScanLine } from "lucide-react";
import { api } from "../lib/api";
import { useBinary } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { Address, Transform } from "../lib/types";
import { BusyButton, ErrorState } from "../ui/Common";

type Pointer = {
  expression: string;
  parameter_dependencies: { index: number; name: string }[];
  unresolved: string[];
};
type Candidate = {
  id: string;
  function_address: Address;
  function_name: string;
  expression: string;
  operations: Transform[];
  input: { address: Address; operation_id: string; pointer: Pointer };
  output: { address: Address; operation_id: string; pointer: Pointer };
  evidence: {
    function_address: Address;
    function_name: string;
    address: Address;
    operation_id: string;
    opcode: string;
  }[];
  mapping_verification: { status: string; scope: string };
  verification: { status: string; tested_bytes: number };
  control: {
    cycle_blocks: string[];
    predicates: {
      operation_id: string;
      address: Address;
      condition: string;
      definition: { opcode: string; inputs: string[] } | null;
    }[];
  };
  assumptions: string[];
};
type Recovery = {
  candidates: Candidate[];
  rejected: { operation_id: string; address: Address; reason: string }[];
  stores_total: number;
  stores_examined: number;
  truncated: boolean;
  helper_failures: Record<string, string>;
};

function openEvidence(
  functionAddress: Address,
  address: Address,
  operationId: string,
) {
  const state = useWorkspace.getState();
  state.navigate(functionAddress);
  state.set({ address, selectedOp: operationId, mode: "RAW" });
}

function PointerValue({ value }: { value: Pointer }) {
  return (
    <>
      <code>{value.expression}</code>
      <span className="muted">
        Parameter ancestry:{" "}
        {value.parameter_dependencies.map((p) => p.name).join(", ") ||
          "unresolved"}
      </span>
      {!!value.unresolved.length && (
        <span className="muted">Unresolved: {value.unresolved.join(", ")}</span>
      )}
    </>
  );
}

function Mapping({
  candidate,
  expanded,
}: {
  candidate: Candidate;
  expanded: boolean;
}) {
  const state = useWorkspace();
  const binary = useBinary();
  return (
    <details className="buffer-mapping" open={expanded}>
      <summary>
        <span className="mono">STORE {candidate.output.address}</span>
        <span>Observed byte mapping</span>
      </summary>
      <div className="buffer-mapping-body">
        <div className="buffer-flow" aria-label="Load to store evidence">
          <button
            className="text-link mono"
            onClick={() =>
              openEvidence(
                candidate.function_address,
                candidate.input.address,
                candidate.input.operation_id,
              )
            }
          >
            LOAD {candidate.input.address}
          </button>
          <ArrowRight size={14} aria-hidden="true" />
          <span>8-bit expression</span>
          <ArrowRight size={14} aria-hidden="true" />
          <button
            className="text-link mono"
            onClick={() =>
              openEvidence(
                candidate.function_address,
                candidate.output.address,
                candidate.output.operation_id,
              )
            }
          >
            STORE {candidate.output.address}
          </button>
        </div>
        <pre>{`stored_byte = ${candidate.expression};`}</pre>
        <div className="pipeline-summary">
          {candidate.operations.map((op, i) => (
            <span key={i}>
              {i > 0 && <ArrowRight size={12} aria-hidden="true" />}
              {op.op.toUpperCase()}{" "}
              {op.op === "not"
                ? ""
                : `0x${op.value.toString(16).padStart(2, "0")}`}
            </span>
          ))}
        </div>
        <p className="buffer-proof">
          Expression equivalence: {candidate.mapping_verification.status} ·
          Inverse: {candidate.verification.status} for all{" "}
          {candidate.verification.tested_bytes} byte values.
        </p>
        <p className="muted">
          {candidate.control.cycle_blocks.length
            ? "This store belongs to a CFG cycle."
            : "No CFG cycle contains this store."}{" "}
          Loop bounds and buffer independence remain unverified.
        </p>
        <button
          onClick={() =>
            state.set({
              cryptoPipeline: {
                origin: binary.data
                  ? {
                      kind: "buffer",
                      binary_sha256: binary.data.sha256,
                      binary_name: binary.data.name,
                      function_address: candidate.function_address,
                      function_name: candidate.function_name,
                      operation_id: candidate.id,
                    }
                  : null,
                operations: candidate.operations,
                data: "",
                language: "python",
              },
              view: "crypto",
            })
          }
        >
          Open byte pipeline in Crypto Lab{" "}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
        <details className="buffer-evidence">
          <summary>Addresses, memory and proof scope</summary>
          <dl className="buffer-pointers">
            <dt>Read pointer</dt>
            <dd>
              <PointerValue value={candidate.input.pointer} />
            </dd>
            <dt>Write pointer</dt>
            <dd>
              <PointerValue value={candidate.output.pointer} />
            </dd>
          </dl>
          <div className="buffer-evidence-table">
            <table>
              <caption>High P-code provenance</caption>
              <thead>
                <tr>
                  <th>Function / address</th>
                  <th>Operation</th>
                </tr>
              </thead>
              <tbody>
                {candidate.evidence.map((e) => (
                  <tr key={`${e.function_address}:${e.operation_id}`}>
                    <td>
                      <button
                        className="text-link mono"
                        onClick={() =>
                          openEvidence(
                            e.function_address,
                            e.address,
                            e.operation_id,
                          )
                        }
                      >
                        {e.function_name} · {e.address}
                      </button>
                    </td>
                    <td className="mono">{e.opcode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Observed controlling predicates</h3>
          {candidate.control.predicates.length ? (
            candidate.control.predicates.map((p) => (
              <p key={p.operation_id} className="mono">
                {p.address} ·{" "}
                {p.definition
                  ? `${p.definition.opcode}(${p.definition.inputs.join(", ")})`
                  : p.condition}
              </p>
            ))
          ) : (
            <p className="muted">
              No controlling predicate recovered. This does not establish
              reachability.
            </p>
          )}
          <h3>Proof scope and assumptions</h3>
          <p>{candidate.mapping_verification.scope}</p>
          <ul>
            {candidate.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      </div>
    </details>
  );
}

export function BufferRecovery({ endpoint }: { endpoint: string }) {
  const [result, setResult] = useState<Recovery | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [endpoint],
  );
  async function recover() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setResult(null);
    setError(null);
    setCancelled(false);
    try {
      const data = await api<Recovery>(`${endpoint}/recover-buffer`, {
        method: "POST",
        signal: controller.signal,
      });
      if (pending.current === controller && !controller.signal.aborted)
        setResult(data);
    } catch (err) {
      if (pending.current === controller && !controller.signal.aborted)
        setError(err);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <section
      className="lab-section buffer-recovery"
      aria-label="Buffer transformation recovery"
      aria-busy={busy}
    >
      <div className="section-heading">
        <h2>Recover buffer transformations</h2>
        <div className="buffer-actions">
          <BusyButton busy={busy} onClick={() => void recover()}>
            <ScanLine size={14} aria-hidden="true" /> Scan byte stores
          </BusyButton>
          {busy && (
            <button
              onClick={() => {
                pending.current?.abort();
                pending.current = null;
                setBusy(false);
                setCancelled(true);
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
      <p className="muted">
        Follow a stored byte back to its source LOAD, including a pure scalar
        helper. Verify the value formula and prepare its inverse.
      </p>
      <p className="buffer-progress muted" role="status">
        {busy
          ? "Reading High P-code and checking byte expressions…"
          : cancelled
            ? "Recovery cancelled."
            : result
              ? `${result.candidates.length} mappings · ${result.stores_examined} / ${result.stores_total} stores examined${result.truncated ? " · store budget reached" : ""}`
              : "Select a buffer function, then scan its stores."}
      </p>
      {!!error && <ErrorState error={error} retry={() => void recover()} />}
      {result && (
        <>
          {!result.candidates.length && (
            <p>
              No supported reversible load-to-store mapping found in this
              function.
            </p>
          )}
          {result.candidates.map((candidate, i) => (
            <Mapping
              key={candidate.id}
              candidate={candidate}
              expanded={i === 0}
            />
          ))}
          {!!result.rejected.length && (
            <details
              className="buffer-evidence"
              open={!result.candidates.length}
            >
              <summary>Unsupported stores · {result.rejected.length}</summary>
              {result.rejected.map((r) => (
                <p key={r.operation_id}>
                  <code>{r.address}</code> · {r.reason}
                </p>
              ))}
            </details>
          )}
          {!!Object.keys(result.helper_failures).length && (
            <details className="buffer-evidence">
              <summary>Unavailable helper bodies</summary>
              {Object.entries(result.helper_failures).map(
                ([address, reason]) => (
                  <p key={address}>
                    <code>{address}</code> · {reason}
                  </p>
                ),
              )}
            </details>
          )}
        </>
      )}
    </section>
  );
}
