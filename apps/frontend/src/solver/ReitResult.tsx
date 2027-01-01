import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileCode2,
  Repeat2,
  SquareTerminal,
} from "lucide-react";
import { BitScene } from "../values/BitScene";
import { type Inverse, comparisonAt } from "../lib/solver";
import { copyText } from "../lib/clipboard";
import { download } from "../lib/api";
import { ByteStrip } from "./hexText";
import type { EditorHandle } from "./SourceBox";
import { IndexMap } from "./IndexMap";

function StageValues({
  original,
  assigned,
}: {
  original: string;
  assigned: string;
}) {
  return (
    <div className="reit-difference" aria-label="Forward step values">
      <strong>Original operation</strong>
      {(
        [
          ["Before", original],
          ["After", assigned],
        ] as const
      ).map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <code>{value || "∅"}</code>
          <button
            className="icon-button"
            title={"Copy " + label.toLowerCase() + " value"}
            aria-label={"Copy " + label.toLowerCase() + " value"}
            onClick={() => void copyText(value, "Value")}
          >
            <Copy size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The inverse: its steps or byte map, the recovered input and the program. */
export function ReitResult({
  result,
  open,
  jump,
  inspect,
  swap,
  openRaw,
}: {
  result: Inverse;
  open: () => void;
  jump: EditorHandle["reveal"];
  inspect: { line: number; column: number } | null;
  swap: () => void;
  openRaw?: (index: number) => void;
}) {
  const [code, showCode] = useState(false);
  const [chosen, choose] = useState(-1);
  const activeRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!inspect) return;
    showCode(false);
    // An array may compare several different bytes on one source line.
    // For ordinary chains the last forward assignment appears first.
    choose(
      result.permutation
        ? comparisonAt(result.trace, inspect)
        : result.trace.findIndex((s) => s.line === inspect.line),
    );
  }, [inspect, result]);
  const selectPair = (index: number, focus = true) => {
    const step = result.trace[index];
    choose(index);
    jump(step.line, step.column, step.end_line, step.end_column, focus);
  };
  useEffect(() => {
    const row = activeRow.current;
    const parent = row?.closest(".reit-scroll");
    if (!row || !parent) return;
    const a = row.getBoundingClientRect(),
      b = parent.getBoundingClientRect();
    if (a.bottom > b.bottom) parent.scrollTop += a.bottom - b.bottom + 5;
    else if (a.top < b.top) parent.scrollTop -= b.top - a.top + 5;
  }, [chosen, code]);
  return (
    <>
      <header className="solver-pane-head reit-plan-head">
        <button aria-pressed={!code} onClick={() => showCode(false)}>
          <Repeat2 size={15} />
          {result.permutation ? "Map" : "Steps"}{" "}
          <small>{result.trace.length}</small>
        </button>
        <button aria-pressed={code} onClick={() => showCode(true)}>
          <FileCode2 size={15} />
          Python
        </button>
        <span className="spacer" />
        <button
          className="icon-button"
          title="Copy Python inverse"
          aria-label="Copy Python inverse"
          onClick={() => void copyText(result.code, "Python inverse")}
        >
          <Copy size={14} />
        </button>
        <button
          className="icon-button"
          title="Save Python inverse"
          aria-label="Save Python inverse"
          onClick={() => download("inverse.py", result.code)}
        >
          <Download size={15} />
        </button>
      </header>
      <div className="reit-scroll">
        {code ? (
          <pre className="reit-code">{result.code}</pre>
        ) : result.permutation ? (
          <IndexMap
            result={result}
            current={chosen}
            select={selectPair}
            swap={swap}
            openRaw={openRaw}
          />
        ) : (
          <>
            {result.value !== null && result.verified ? (
              <div
                className="reit-answer"
                data-width={result.width ?? undefined}
              >
                <div>
                  <span>
                    Recovered <code>{result.input_name}</code>
                  </span>
                  <button
                    title="Copy recovered value"
                    aria-label="Copy recovered value"
                    onClick={() =>
                      void copyText(result.value!, "Recovered value")
                    }
                  >
                    <code>{result.value || "Empty buffer"}</code>
                    <Copy size={15} />
                  </button>
                  <span className="reit-verified">
                    <Check size={14} />
                    Forward replay matched
                  </span>
                </div>
                {result.width ? (
                  <BitScene compact value={result.value} width={result.width} />
                ) : (
                  <ByteStrip text={result.value} />
                )}
              </div>
            ) : (
              <div className="reit-built">
                <Repeat2 size={20} />
                <div>
                  <strong>Inverse built</strong>
                  <p>
                    Supply an output{result.requires_key ? " and key" : ""} to
                    check the recovered input.
                  </p>
                </div>
              </div>
            )}
            <div className="reit-steps-title">
              Undo in this order{" "}
              <span>{result.width ? result.width + "-bit" : "Bytes"}</span>
            </div>
            <ol className="reit-trace" data-width={result.width ?? undefined}>
              {result.trace.map((step, index) => (
                <li
                  key={index}
                  ref={chosen === index ? activeRow : undefined}
                  style={{ animationDelay: Math.min(index * 50, 250) + "ms" }}
                >
                  <button
                    title={"Locate source line " + step.line}
                    aria-pressed={chosen === index}
                    onClick={() => {
                      choose(chosen === index ? -1 : index);
                      jump(step.line);
                    }}
                  >
                    <span className="reit-seq">{index + 1}</span>
                    <span className="reit-step">
                      <strong>{step.inverse}</strong>
                      <small>
                        Undo {step.forward}{" "}
                        {step.address && " · " + step.address}
                      </small>
                    </span>
                    {step.after !== null && (
                      <code title="Click to inspect the forward values">
                        {step.after.length > 28
                          ? step.after.slice(0, 27) + "…"
                          : step.after || "∅"}
                      </code>
                    )}
                    <span className="reit-line">
                      L{step.line}
                      <ArrowUpRight size={12} />
                    </span>
                  </button>
                  {chosen === index &&
                    step.after !== null &&
                    step.before !== null && (
                      <StageValues
                        original={step.after}
                        assigned={step.before}
                      />
                    )}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <footer className="reit-open">
        <span>
          {result.permutation && result.target === null
            ? "Input required"
            : result.requires_key
              ? "Key passed separately"
              : "Python 3 · stdin"}
        </span>
        <button className="primary" onClick={open}>
          <SquareTerminal size={15} />
          Open in Solver
          <ArrowRight size={14} />
        </button>
      </footer>
    </>
  );
}
