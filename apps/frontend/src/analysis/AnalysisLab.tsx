import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Cpu, ArrowRight, Play, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import { useFunction, useBinary } from "../lib/queries";
import type { Transform } from "../lib/types";
import { BusyButton, Empty, ErrorState, Status } from "../ui/Common";
import { BufferRecovery } from "./BufferRecovery";

interface Recovery {
  operations: Transform[];
  expression: string;
  original_addresses: string[];
  explanation: string;
  inverse_code: string;
  assumptions: string[];
  verification: { status: string };
}
interface Emulation {
  registers: Record<string, string>;
  reason: string;
  returned: boolean;
  trace: string[];
  assumptions: string[];
}
interface Symbolic {
  status: string;
  solutions: string[];
  reason: string;
  steps: number;
  elapsed_seconds: number;
  assumptions: string[];
}
export function AnalysisLab() {
  const state = useWorkspace(),
    fn = useFunction(),
    binary = useBinary();
  const [registers, setRegisters] = useState('{"rdi":"0x41"}'),
    [target, setTarget] = useState("0x64"),
    [budget, setBudget] = useState(1000),
    [timeout, setTimeoutValue] = useState(10);
  const endpoint = `/binaries/${state.binaryId}/functions/${state.functionAddress}`;
  const recovery = useMutation({
    mutationFn: () => api<Recovery>(`${endpoint}/recover`, { method: "POST" }),
  });
  const emulation = useMutation({
    mutationFn: () =>
      api<Emulation>(`${endpoint}/emulate`, {
        method: "POST",
        body: JSON.stringify({
          registers: JSON.parse(registers),
          instruction_budget: budget,
          timeout_ms: 1000,
        }),
      }),
  });
  const symbolic = useMutation({
    mutationFn: () =>
      api<Symbolic>(`${endpoint}/symbolic`, {
        method: "POST",
        body: JSON.stringify({
          width: 8,
          target: Number(target),
          instruction_budget: Math.min(budget, 10000),
          timeout_seconds: timeout,
          maximum_states: 32,
          maximum_solutions: 8,
        }),
      }),
  });
  if (!state.functionAddress)
    return (
      <Empty title="Select a function first">
        Open a function in the static workspace, then return to Analysis Lab.
      </Empty>
    );
  return (
    <div className="analysis-lab scroll-pane">
      <div className="page-heading">
        <div>
          <span className="eyebrow">FUNCTION EXPERIMENTS</span>
          <h1>
            <Cpu size={23} /> Analysis Lab
          </h1>
          <p>
            {fn.data?.name || "Selected function"} ·{" "}
            <code>{state.functionAddress}</code>
          </p>
        </div>
        <button onClick={() => state.set({ view: "workspace" })}>
          Back to code
        </button>
      </div>
      <BufferRecovery endpoint={endpoint} />
      <section className="lab-section">
        <div className="section-heading">
          <h2>Recover a scalar transformation</h2>
          <BusyButton
            busy={recovery.isPending}
            onClick={() => recovery.mutate()}
          >
            <ShieldCheck size={14} /> Recover & verify
          </BusyButton>
        </div>
        <p className="muted">
          Derive a reversible 8-bit chain from the actual SSA return value.
        </p>
        {recovery.isError && <ErrorState error={recovery.error} />}{" "}
        {recovery.data && (
          <>
            <pre>{`return ${recovery.data.expression};`}</pre>
            <Status value={recovery.data.verification.status} />
            <p>{recovery.data.explanation}</p>
            <div className="pipeline-summary">
              {recovery.data.operations.map((op, i) => (
                <span key={i}>
                  {i > 0 && <ArrowRight size={12} />} {op.op.toUpperCase()}{" "}
                  {op.value}
                </span>
              ))}
            </div>
            <p className="mono muted">
              Evidence: {recovery.data.original_addresses.join(", ")}
            </p>
            <button
              onClick={() =>
                state.set({
                  cryptoPipeline: {
                    origin:
                      binary.data && state.functionAddress
                        ? {
                            kind: "scalar",
                            binary_sha256: binary.data.sha256,
                            binary_name: binary.data.name,
                            function_address: state.functionAddress,
                            function_name:
                              fn.data?.name ?? state.functionAddress,
                            operation_id: null,
                          }
                        : null,
                    operations: recovery.data!.operations,
                    data: "",
                    language: "python",
                  },
                  view: "crypto",
                })
              }
            >
              Open recovered pipeline in Crypto Lab
            </button>
            <details>
              <summary>Assumptions</summary>
              {recovery.data.assumptions.map((a) => (
                <p key={a}>{a}</p>
              ))}
            </details>
          </>
        )}
      </section>
      <section className="lab-section">
        <div className="section-heading">
          <h2>Unicorn emulation</h2>
          <BusyButton
            busy={emulation.isPending}
            onClick={() => emulation.mutate()}
          >
            <Play size={14} /> Emulate function
          </BusyButton>
        </div>
        <p className="muted">
          Fresh stack and selected function bytes. System calls are blocked.
        </p>
        <label className="field-label">
          Input registers (JSON)
          <textarea
            aria-label="Emulation registers"
            className="mono"
            rows={3}
            value={registers}
            onChange={(e) => setRegisters(e.target.value)}
          />
        </label>
        <label className="field-label">
          Instruction budget
          <input
            type="number"
            min="1"
            max="100000"
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
          />
        </label>
        {emulation.isError && <ErrorState error={emulation.error} />}{" "}
        {emulation.data && (
          <>
            <p>{emulation.data.reason}</p>
            <table>
              <tbody>
                {Object.entries(emulation.data.registers).map(
                  ([name, value]) => (
                    <tr key={name}>
                      <td className="mono">{name}</td>
                      <td className="mono">{value}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
            <details>
              <summary>Instruction trace and model assumptions</summary>
              <pre>{emulation.data.trace.join("\n")}</pre>
              {emulation.data.assumptions.map((a) => (
                <p key={a}>{a}</p>
              ))}
            </details>
          </>
        )}
      </section>
      <section className="lab-section">
        <div className="section-heading">
          <h2>angr / Claripy scalar solver</h2>
          <BusyButton
            busy={symbolic.isPending}
            onClick={() => symbolic.mutate()}
          >
            Solve return constraint
          </BusyButton>
        </div>
        <p className="muted">
          Find a byte argument producing the selected byte return value.
          External calls are rejected.
        </p>
        <div className="debug-controls">
          <label>
            Return target
            <input
              aria-label="Symbolic return target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label>
            Timeout (s)
            <input
              type="number"
              min="1"
              max="30"
              value={timeout}
              onChange={(e) => setTimeoutValue(Number(e.target.value))}
            />
          </label>
        </div>
        {symbolic.isError && <ErrorState error={symbolic.error} />}{" "}
        {symbolic.data && (
          <>
            <Status value={symbolic.data.status} />
            <p>
              {symbolic.data.reason} · {symbolic.data.steps} steps ·{" "}
              {symbolic.data.elapsed_seconds}s
            </p>
            <pre>
              {symbolic.data.solutions.length
                ? symbolic.data.solutions.join("\n")
                : "No satisfying input returned."}
            </pre>
            {symbolic.data.assumptions.map((a) => (
              <p className="muted" key={a}>
                {a}
              </p>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
