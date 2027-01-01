import { Braces, ChevronRight } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail } from "../lib/types";
import { SourceActions } from "../values/SourceActions";

function CText({ text }: { text: string }) {
  return (
    <>
      {text
        .split(
          /(\b(?:uint(?:8|16|32|64)_t|const|return|void|0x[0-9a-f]+U(?:LL)?|\d+)\b)/g,
        )
        .map((part, i) => {
          if (i % 2 === 0) return part;
          const kind =
            part.startsWith("uint") || part === "void"
              ? "type"
              : /^\d/.test(part)
                ? "literal"
                : "keyword";
          return (
            <span key={i} className={"code-" + kind}>
              {part}
            </span>
          );
        })}
    </>
  );
}

export function CSource({
  fn,
  inspectReturn,
}: {
  fn: FunctionDetail;
  inspectReturn: () => void;
}) {
  const { set, inspect, inspection, preview } = useWorkspace();
  const source = fn.return_source;
  if (!source || "reason" in source)
    return (
      <div className="source-view scroll-pane">
        <section className="source-empty">
          <Braces size={22} />
          <h3>Cannot export a single expression</h3>
          <p>{source?.reason ?? "This analysis has no C export data."}</p>
          <p>
            C99 export supports a single integer return value with known inputs
            and operations. Use READ to inspect other values in this function.
          </p>
          <button onClick={() => set({ mode: "READ" })}>
            View pseudocode
            <ChevronRight size={14} />
          </button>
        </section>
      </div>
    );
  return (
    <div className="source-view scroll-pane" aria-label="C99 return expression">
      <div className="source-view-title">
        <h3>
          <Braces size={16} />
          Return expression
        </h3>
        <SourceActions source={source.code} filename="vera_compute.c" />
      </div>
      <p>
        Standalone arithmetic only. Control flow, calls and memory are excluded.
      </p>
      {source.arguments.length > 0 && (
        <div className="source-args">
          {source.arguments.map((arg) => (
            <button
              key={arg.id}
              title={"Inspect " + arg.label}
              aria-pressed={inspection?.valueId === arg.id}
              onClick={() => {
                const token = fn.line_map.find((t) => t.value_id === arg.id);
                inspect(
                  { valueId: arg.id, token },
                  token?.address,
                  token?.operation_id,
                );
              }}
            >
              <code>
                {arg.name} = {arg.label}
                {preview?.values.has(arg.id) && (
                  <span className="sample-label">
                    {preview.values.get(arg.id)}
                  </span>
                )}
              </code>
              <small>{arg.width} bits</small>
            </button>
          ))}
        </div>
      )}
      <div className="source-body">
        <code className="muted">{"#include <stdint.h>\n"}</code>
        <code>
          <CText text={source.header} />
        </code>
        {source.statements.map((s) => (
          <button
            key={s.value_id}
            title={"Inspect " + s.name + " · " + s.address}
            aria-pressed={inspection?.valueId === s.value_id}
            onClick={() => {
              const token = fn.line_map.find(
                (t) =>
                  t.value_id === s.value_id &&
                  t.operation_id === s.operation_id,
              );
              inspect(
                { valueId: s.value_id, token, label: s.name },
                s.address,
                s.operation_id,
              );
            }}
          >
            <code>
              <CText text={s.text} />
              {preview?.values.has(s.value_id) && (
                <span className="sample-label">
                  {preview.values.get(s.value_id)}
                </span>
              )}
            </code>
            <small>{s.address}</small>
          </button>
        ))}
        <button
          onClick={inspectReturn}
          aria-pressed={inspection?.valueId === source.value_id}
        >
          <code>
            <CText text={"    return " + source.result + ";"} />
          </code>
        </button>
        <code>{"}"}</code>
      </div>
      <p>
        Select an argument or line to see its inputs and original instruction.
      </p>
    </div>
  );
}
