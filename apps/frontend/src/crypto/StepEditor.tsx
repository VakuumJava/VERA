import { useState } from "react";
import { ArrowDown, ArrowRight, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { Pipeline, TransformKind } from "../lib/types";
import {
  addStep,
  changeStep,
  labels,
  moveStep,
  removeStep,
  tableText,
  typeTable,
  usesConstant,
  usesTable,
} from "./steps";

interface Props {
  pipeline: Pipeline;
  update: (change: Partial<Pipeline>) => void;
}

/** The operations of the pipeline, in the order they apply to a byte. */
export function StepEditor({ pipeline, update }: Props) {
  const [kind, setKind] = useState<TransformKind>("xor");
  const { operations } = pipeline;
  return (
    <>
      <div className="pipeline-stages">
        {operations.map((_, i) => (
          <Step key={i} index={i} pipeline={pipeline} update={update} />
        ))}
        {!operations.length && (
          <div className="pipeline-empty">
            <span className="pipeline-mark" aria-hidden="true">
              x <ArrowRight size={18} /> f(x)
            </span>
            <p>Add the first operation to your pipeline.</p>
            <span className="muted">
              XOR, modular arithmetic, rotations or a reversible table.
            </span>
          </div>
        )}
      </div>
      <div className="add-step">
        <select
          aria-label="Operation to add"
          value={kind}
          onChange={(e) => setKind(e.target.value as TransformKind)}
        >
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button
          disabled={operations.length >= 64}
          onClick={() => update(addStep(pipeline, kind))}
        >
          <Plus size={14} /> Add operation
        </button>
      </div>
    </>
  );
}

function Step({ index, pipeline, update }: Props & { index: number }) {
  const { operations } = pipeline;
  const { op, value } = operations[index];
  const number = index + 1;
  return (
    <div className="pipeline-step">
      <div className="step-index">{number}</div>
      <div className="step-body">
        <div className="step-head">
          <strong>{labels[op]}</strong>
          <div>
            <button
              className="icon-button"
              aria-label={`Move step ${number} up`}
              disabled={index === 0}
              onClick={() => update(moveStep(pipeline, index, -1))}
            >
              <ArrowUp size={13} />
            </button>
            <button
              className="icon-button"
              aria-label={`Move step ${number} down`}
              disabled={number === operations.length}
              onClick={() => update(moveStep(pipeline, index, 1))}
            >
              <ArrowDown size={13} />
            </button>
            <button
              className="icon-button"
              aria-label={`Remove step ${number}`}
              onClick={() => update(removeStep(pipeline, index))}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
        {usesConstant(op) && (
          <label className="inline-field">
            {op === "rol" || op === "ror" ? "Rotation" : "Constant"}
            <input
              type="number"
              aria-label={`Step ${number} constant`}
              min="0"
              max="255"
              value={value}
              onChange={(e) =>
                update(
                  changeStep(pipeline, index, {
                    value: Number(e.target.value),
                  }),
                )
              }
            />
            <span className="mono">
              0x{value.toString(16).padStart(2, "0")}
            </span>
          </label>
        )}
        {usesTable(op) && (
          <label className="field-label">
            {op === "lookup"
              ? "256 unique byte values"
              : "Output index → input index"}
            <textarea
              aria-label={`Step ${number} table`}
              rows={3}
              maxLength={32768}
              value={tableText(pipeline)[index]}
              placeholder={op === "lookup" ? "0, 1, 2, …, 255" : "2, 0, 1"}
              onChange={(e) =>
                update(typeTable(pipeline, index, e.target.value))
              }
            />
          </label>
        )}
      </div>
    </div>
  );
}
