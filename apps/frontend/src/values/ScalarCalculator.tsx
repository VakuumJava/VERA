import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Equal,
  LoaderCircle,
  Pin,
  Sigma,
} from "lucide-react";
import type {
  Calculation,
  CalculationResult,
  ValueProgram,
  ValueSample,
} from "../lib/types";
import { useLocalJob } from "../lib/useLocalJob";
import { ErrorState } from "../ui/Common";
import { indexValues, valueLabel } from "./values";
import { BitScene } from "./BitScene";
import { NumericReadout } from "./NumericReadout";
import { SourceActions } from "./SourceActions";

export type Calculate = (
  request: Calculation,
  signal: AbortSignal,
) => Promise<CalculationResult>;

interface Props {
  program: ValueProgram;
  valueId: string;
  calculate: Calculate;
  onStep?: (id: string | null) => void;
  onTrace?: (trace: ValueSample["trace"] | null) => void;
  selectedStep?: string | null;
  example?: boolean;
  startSolving?: boolean;
  initialResult?: CalculationResult;
  defaultInputs?: ReadonlyMap<string, string>;
  onEditInputs?: (entries: Record<string, string>) => void;
  onPreview?: (
    sample: ValueSample,
    args: CalculationResult["arguments"],
  ) => void;
}

export function ScalarCalculator({
  program,
  valueId,
  calculate,
  onStep,
  onTrace,
  selectedStep,
  example = false,
  startSolving = false,
  initialResult,
  defaultInputs,
  onEditInputs,
  onPreview,
}: Props) {
  const { nodes } = useMemo(() => indexValues(program), [program]);
  const selected = nodes.get(valueId);
  const fact = program.values[valueId];
  const args = fact?.inputs.map((id) => nodes.get(id)!).filter(Boolean) ?? [];
  const [solving, setSolving] = useState(startSolving && !!args.length);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [localStep, setLocalStep] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>(() =>
    startSolving
      ? {}
      : Object.fromEntries(
          args.map((v) => [
            v.id,
            defaultInputs?.get(v.id) ?? (example ? "0x41" : ""),
          ]),
        ),
  );
  const { result, error, busy, reset, run } =
    useLocalJob<CalculationResult>(initialResult);
  const initial = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chooseStep = onStep ?? setLocalStep;
  function clear() {
    clearTimeout(initial.current);
    reset();
    setSampleIndex(0);
    chooseStep(null);
  }
  function submit() {
    clear();
    const fixed = Object.fromEntries(
      Object.entries(inputs).filter(([, v]) => v.trim()),
    );
    const request: Calculation = {
      value_id: valueId,
      inputs: fixed,
      ...(solving ? { target: target.trim() } : {}),
    };
    void run((signal) => calculate(request, signal));
  }
  // This component is keyed by its caller to the expression/source revision.
  // Auto-calculate only with known arguments, never assume a missing input.
  useEffect(() => {
    if (
      !initialResult &&
      !solving &&
      (example ||
        fact?.status === "constant" ||
        (onEditInputs && defaultInputs?.size)) &&
      args.every((arg) => inputs[arg.id]?.trim())
    ) {
      initial.current = setTimeout(() => submit(), 80);
      return () => clearTimeout(initial.current);
    }
  }, []);
  const sample = result?.solutions[sampleIndex];
  useEffect(() => {
    onTrace?.(sample?.trace ?? null);
  }, [onTrace, sample]);
  if (!selected || !fact)
    return <p className="muted">No integer expression is available.</p>;
  if (fact.reason) return <p className="value-limit">{fact.reason}</p>;
  const steps = sample?.trace ?? [];
  const currentId = onStep ? selectedStep : localStep;
  const currentIndex = steps.findIndex((x) => x.id === currentId);
  const outside = !!currentId && !!sample && currentIndex < 0;
  const pos = currentIndex < 0 ? steps.length - 1 : currentIndex;
  const step = steps[pos];
  const current = step && pos !== steps.length - 1 ? step : null;
  const currentValue = current?.value ?? sample?.value;
  const canRun = solving
    ? !!target.trim()
    : args.every((v) => !!inputs[v.id]?.trim());
  return (
    <section className="scalar-calc" aria-label="Local integer calculator">
      <div className="calc-entry">
        <div className="calc-toolbar">
          <div className="segmented" role="group" aria-label="Calculation mode">
            <button
              type="button"
              aria-pressed={!solving}
              onClick={() => {
                if (solving) {
                  clear();
                  setSolving(false);
                  if (sample) {
                    setInputs(sample.inputs);
                    onEditInputs?.(sample.inputs);
                  }
                }
              }}
            >
              <Equal size={14} />
              Calculate
            </button>
            <button
              type="button"
              aria-pressed={solving}
              disabled={!args.length}
              title={
                args.length
                  ? "Find inputs for a target value"
                  : "This expression is constant"
              }
              onClick={() => {
                if (!solving) {
                  clear();
                  setSolving(true);
                  setInputs({});
                  if (sample) setTarget(sample.value);
                }
              }}
            >
              <Sigma size={14} />
              Solve for input
            </button>
          </div>
          <span className="source-label">Z3 · local</span>
        </div>
        <form
          className="calc-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (canRun && !busy) submit();
          }}
        >
          {solving && (
            <label className="field-label">
              <span>
                Target <small>{selected.size * 8}-bit</small>
              </span>
              <input
                className="mono"
                autoFocus
                required
                placeholder="e.g. 0x23"
                autoComplete="off"
                maxLength={68}
                aria-label="Solver target"
                value={target}
                onChange={(e) => {
                  clear();
                  setTarget(e.target.value);
                }}
              />
            </label>
          )}
          {args.map((v) => (
            <label key={v.id} className="field-label">
              <span>
                <code>{valueLabel(v)}</code> <small>{v.size * 8}-bit</small>
              </span>
              <input
                className="mono"
                aria-label={"Argument " + v.text}
                maxLength={68}
                autoComplete="off"
                required={!solving}
                placeholder={solving ? "Any value" : "0x41 or 65"}
                value={inputs[v.id] ?? ""}
                onChange={(e) => {
                  clear();
                  setInputs({ ...inputs, [v.id]: e.target.value });
                  if (!solving) onEditInputs?.({ [v.id]: e.target.value });
                }}
              />
            </label>
          ))}
          {busy ? (
            <button className="cancel-job" type="button" onClick={clear}>
              <LoaderCircle className="spin" size={14} />
              Cancel
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!canRun}>
              {solving ? "Solve" : "Evaluate"}
              <ArrowRight size={14} />
            </button>
          )}
        </form>
        <p className="calc-help">
          {solving
            ? "Leave an input blank to solve for it. Fill it to hold it fixed."
            : args.length
              ? "Decimal, 0x hex or 0b binary. Each step wraps to its own width."
              : "No input required. All operands are constants."}
        </p>
        {error && <ErrorState error={error} />}
        {result && (
          <div className="calc-results" aria-live="polite">
            {result.status === "unsat" ? (
              <p className="value-limit">
                No solution for this expression and these inputs.
              </p>
            ) : (
              sample && (
                <div className="calc-verified">
                  <Check size={14} />
                  {solving
                    ? `${result.solutions.length}${result.complete ? "" : "+"} solution${result.solutions.length === 1 && result.complete ? "" : "s"} · arithmetic checked`
                    : "Checked by integer replay"}
                </div>
              )
            )}
            {result.reason && <p className="value-limit">{result.reason}</p>}
            {outside && (
              <p className="value-limit">
                This line is outside the active expression. Choose Use value to
                calculate it separately.
              </p>
            )}
            {sample && solving && (
              <div className="solution-list">
                {result.solutions.map((row, i) => (
                  <button
                    key={i}
                    aria-pressed={sampleIndex === i}
                    onClick={() => {
                      setSampleIndex(i);
                      chooseStep(null);
                    }}
                  >
                    {result.arguments.map((arg) => (
                      <code key={arg.id}>
                        {arg.label} = {row.inputs[arg.id]}
                      </code>
                    ))}
                    <ArrowRight size={12} />
                    <code>{row.value}</code>
                  </button>
                ))}
              </div>
            )}
            {steps.length > 0 && (
              <div className="trace-stepper">
                <button
                  type="button"
                  className="icon-button"
                  disabled={pos === 0}
                  aria-label="Previous calculation step"
                  onClick={() => chooseStep(steps[pos - 1].id)}
                >
                  <ChevronLeft size={16} />
                </button>
                <select
                  aria-label="Calculation step"
                  value={step.id}
                  onChange={(e) => chooseStep(e.target.value)}
                >
                  {steps.map((s, i) => (
                    <option key={s.id} value={s.id}>
                      {i + 1}/{steps.length} · {s.opcode.replace("INT_", "")} ·{" "}
                      {s.address ?? "line " + s.line} → {s.value}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-button"
                  disabled={pos === steps.length - 1}
                  aria-label="Next calculation step"
                  onClick={() => chooseStep(steps[pos + 1].id)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            {sample && onPreview && (
              <button
                type="button"
                className="preview-apply"
                onClick={() => onPreview(sample, result.arguments)}
                title="Show this arithmetic example until you change functions"
              >
                <Pin size={14} /> Show values in code
              </button>
            )}
          </div>
        )}
      </div>
      {result && sample && currentValue && (
        <div className="calc-output">
          <div className="calc-number">
            <span className="source-label">
              {current
                ? `Step ${pos + 1} · ${current.opcode.replace("INT_", "")}`
                : "Result"}
            </span>
            <NumericReadout
              value={currentValue}
              width={current?.width ?? result.width}
            />
          </div>
          <BitScene
            value={currentValue}
            width={current?.width ?? result.width}
          />
        </div>
      )}
      {result && (
        <div className="calc-export">
          <details className="code-disclosure">
            <summary>
              <Code2 size={15} />
              Python solver<span>z3-solver</span>
            </summary>
            <p>{result.scope}</p>
            {result.arguments.length > 0 && (
              <p className="mono">
                {result.arguments
                  .map((arg) => arg.name + " = " + arg.label)
                  .join(" · ")}
              </p>
            )}
            <pre>{result.code}</pre>
          </details>
          <SourceActions source={result.code} filename="vera_solve.py" />
        </div>
      )}
      {result?.c_code && (
        <div className="calc-export">
          <details className="code-disclosure">
            <summary>
              <Code2 size={15} />
              Selected expression<span>C99</span>
            </summary>
            <p>{result.scope}</p>
            {result.arguments.length > 0 && (
              <p className="mono">
                {result.arguments
                  .map((arg) => arg.name + " = " + arg.label)
                  .join(" · ")}
              </p>
            )}
            <pre>{result.c_code}</pre>
          </details>
          <SourceActions
            source={result.c_code}
            filename="vera_expression.c"
            values={
              sample && result.arguments.map((arg) => sample.inputs[arg.id])
            }
          />
        </div>
      )}
      {result?.c_error && <p className="value-limit">{result.c_error}</p>}
    </section>
  );
}
