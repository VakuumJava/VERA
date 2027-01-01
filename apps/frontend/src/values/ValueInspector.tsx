import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  GitBranch,
  List,
  Search,
  Sigma,
} from "lucide-react";
import { useWorkspace } from "../lib/store";
import { aliasKey } from "../code/reader";
import type { FunctionDetail, Operation } from "../lib/types";
import { functionValues, valueLabel, returnValue } from "./values";
import { BitScene } from "./BitScene";
import { NumericReadout } from "./NumericReadout";
import { ArgumentSource } from "./ArgumentSource";
import { SourceLocations } from "./SourceLocations";
import { parameterFor } from "./arguments";
import { AliasEditor } from "./AliasEditor";
import { Binding } from "./Binding";
import { Variables } from "./Variables";
import { inspectReturn } from "./inspectReturn";
import { statusNames } from "./statusNames";

/** Everything known about the value under the cursor. */
export function ValueInspector({ fn }: { fn: FunctionDetail }) {
  const state = useWorkspace();
  const binaryId = state.binaryId!;
  const inspection = state.inspection;
  const { nodes, producers, uses, symbols } = functionValues(fn);
  const token = inspection?.token;
  const symbolId =
    token?.symbol_id ??
    (inspection?.valueId ? nodes.get(inspection.valueId)?.symbol_id : null);
  const ids = symbolId ? Array.from(symbols.get(symbolId) ?? []) : [];
  const key =
    inspection?.valueId ??
    (token?.role !== "declaration" && ids.length === 1 ? ids[0] : undefined);
  const node = key ? nodes.get(key) : undefined;
  const parameter = parameterFor(fn, node, token);
  const fact = key ? fn.values[key] : undefined;
  const sample =
    key && !fact?.value ? state.preview?.values.get(key) : undefined;
  const definition = key ? producers.get(key) : undefined;
  const assignments = ids.filter((id) => id !== key && producers.has(id));
  const symbol = token?.symbol_id
    ? token
    : fn.line_map.find((t) => symbolId && t.symbol_id === symbolId);
  const width = node ? node.size * 8 : token?.size ? token.size * 8 : null;
  const name =
    inspection?.label || token?.text || (node && valueLabel(node)) || "Value";
  const returned = returnValue(fn);
  const contributes =
    key &&
    returned &&
    key !== returned.id &&
    fn.values[returned.id]?.inputs.includes(key);
  const isString =
    token?.kind === "literal" &&
    /^(?:u8|[LuU])?"/.test(token.text) &&
    !!fact?.value;
  function showCode(op?: Operation) {
    if (op) {
      const site = fn.line_map.find(
        (t) => t.value_id === key && t.operation_id === op.id,
      );
      state.set({
        address: op.address,
        selectedOp: op.id,
        inspection: { ...inspection, valueId: key, token: site },
      });
    }
    if (state.mode !== "RAW") state.set({ mode: "READ" });
    state.showPane(
      "decompiler",
      !op && token ? { line: token.line } : undefined,
    );
  }
  if (!inspection)
    return <Variables fn={fn} binaryId={binaryId} onCode={() => showCode()} />;
  const calculate = (calculator: "evaluate" | "solve") =>
    state.set({ inspection: { ...inspection, valueId: key, calculator } });
  const kind = () => {
    if (isString) return "String address";
    if (fact) return statusNames[fact.status];
    return token?.role === "declaration" ? "Declaration" : "Unresolved";
  };
  return (
    <div className="value-inspector">
      <div className="value-main">
        <div className="value-top">
          <span>{kind()}</span>
          {width && <span>{width} bits</span>}
          {(node?.data_type || token?.data_type) && (
            <code>{node?.data_type || token?.data_type}</code>
          )}
          <button
            className="icon-button"
            aria-label="All variables"
            title="All variables"
            onClick={() => state.set({ inspection: null })}
          >
            <List size={15} />
          </button>
        </div>
        {symbol && !inspection.label ? (
          <AliasEditor
            key={aliasKey(binaryId, fn, symbol)}
            fn={fn}
            token={symbol}
            binaryId={binaryId}
          />
        ) : (
          <h3 className="mono">{name}</h3>
        )}
        {isString && fact?.value ? (
          <div className="string-jump">
            <code>{fact.value}</code>
            <button
              className="text-link"
              onClick={() =>
                state.set({
                  palette: true,
                  searchPreset: { scope: "references", text: fact.value! },
                })
              }
            >
              Find references <ArrowRight size={13} />
            </button>
          </div>
        ) : fact?.value && width ? (
          <NumericReadout value={fact.value} width={width} />
        ) : sample && width ? (
          <div className="sample-number">
            <span>Calculated example</span>
            <NumericReadout value={sample} width={width} />
          </div>
        ) : null}
        {fact?.expression &&
          fact.expression !== fact.value &&
          fact.status !== "argument" && (
            <pre className="value-expression">{fact.expression}</pre>
          )}
        {parameter ? (
          <ArgumentSource fn={fn} parameter={parameter} />
        ) : (
          fact?.status === "argument" && (
            <p className="value-caption">
              The input could not be matched to a parameter in this signature.
            </p>
          )
        )}
        {contributes && (
          <button className="value-return" onClick={() => inspectReturn(fn)}>
            <Sigma size={14} />
            Inspect return expression <ArrowRight size={13} />
          </button>
        )}
        {fact?.reason ? (
          <p className="value-limit">{fact.reason}</p>
        ) : !fact && !parameter ? (
          <p className="value-limit">
            {ids.length > 1
              ? "Several assignments share this name. Select a definition below."
              : "IDA did not map this token to a scalar definition."}
          </p>
        ) : null}
        {fact &&
          key &&
          !fact.reason &&
          fact.inputs.length > 0 &&
          (fact.status !== "argument" ||
            inspection.label === "Return value") && (
            <div className="value-actions">
              <button className="primary" onClick={() => calculate("evaluate")}>
                Calculate
              </button>
              <button onClick={() => calculate("solve")}>
                <Sigma size={14} />
                Solve
              </button>
            </div>
          )}
        <div className="value-jumps">
          <button className="text-link" onClick={() => showCode()}>
            <ArrowLeft size={13} />
            Code{token ? " · " + token.line : ""}
          </button>
          {(token?.address || definition) && (
            <button
              className="text-link"
              onClick={() => {
                state.set({
                  address:
                    token?.address ?? definition?.address ?? state.address,
                });
                state.showPane("assembly");
              }}
            >
              Assembly
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
      {symbolId && (
        <SourceLocations fn={fn} symbolId={symbolId} selected={token} />
      )}
      {definition && (
        <Definition fn={fn} op={definition} show={() => showCode(definition)} />
      )}
      {!isString && (fact?.value || sample) && width && (
        <section className="value-bits">
          <BitScene value={fact?.value ?? sample!} width={width} compact />
        </section>
      )}
      {definition && definition.inputs.length > 0 && (
        <section>
          <h4>
            {definition.opcode === "MULTIEQUAL"
              ? "Incoming values"
              : "Operands"}
          </h4>
          {Array.from(new Map(definition.inputs.map((v) => [v.id, v])).values())
            .slice(0, 48)
            .map((value) => (
              <Binding key={value.id} fn={fn} value={value} />
            ))}
          {definition.inputs.length > 48 && (
            <p>
              Showing up to 48 distinct operands. See P-code for all inputs.
            </p>
          )}
        </section>
      )}
      {assignments.length > 0 && (
        <section>
          <h4>
            {key ? "Other definitions" : "Definitions"}{" "}
            <span>{assignments.length}</span>
          </h4>
          {assignments.slice(0, 48).map((id) => (
            <Binding key={id} fn={fn} value={nodes.get(id)!} step />
          ))}
          {assignments.length > 48 && (
            <p>Showing the first 48. See P-code for the full list.</p>
          )}
        </section>
      )}
      {key && (
        <Uses
          key={key}
          operations={uses.get(key) ?? []}
          show={showCode}
          constant={isString ? null : fact?.value}
        />
      )}
    </div>
  );
}

/** The one operation that writes this value. */
function Definition({
  fn,
  op,
  show,
}: {
  fn: FunctionDetail;
  op: Operation;
  show: () => void;
}) {
  const state = useWorkspace();
  const merge = op.opcode === "MULTIEQUAL";
  const select = () => state.set({ selectedOp: op.id, address: op.address });
  return (
    <section>
      <h4>{merge ? "SSA merge" : "SSA definition"}</h4>
      <button className="value-definition" onClick={show}>
        <span>
          <code>{op.opcode}</code>
          <code>{op.address}</code>
        </span>
        {!merge && (
          <code>
            {fn.instructions.find((i) => i.address === op.address)?.text ??
              "High P-code"}
          </code>
        )}
      </button>
      <div className="value-links">
        <button
          className="text-link"
          onClick={() => {
            select();
            state.showPane("pcode");
          }}
        >
          P-code
        </button>
        <button
          className="text-link"
          onClick={() => {
            select();
            state.set({ inspectorTab: "evidence" });
          }}
        >
          <GitBranch size={13} />
          Slice here
        </button>
      </div>
    </section>
  );
}

/** Where the value is read. */
function Uses({
  operations,
  show,
  constant,
}: {
  operations: Operation[];
  show: (op: Operation) => void;
  constant?: string | null;
}) {
  const set = useWorkspace((s) => s.set);
  const [all, showAll] = useState(false);
  return (
    <section>
      <h4>
        Uses of this value <span>{operations.length}</span>
      </h4>
      {operations.slice(0, all ? operations.length : 6).map((op) => (
        <button key={op.id} onClick={() => show(op)} className="value-site">
          <code>{op.callee?.name ?? op.opcode}</code>
          <code>{op.address}</code>
        </button>
      ))}
      {!operations.length && <p>No direct SSA uses in this function.</p>}
      {operations.length > 6 && (
        <button className="text-link" onClick={() => showAll(!all)}>
          {all ? "Show fewer" : "Show all uses"}
        </button>
      )}
      {constant && (
        <button
          className="text-link"
          onClick={() =>
            set({
              palette: true,
              searchPreset: { scope: "constant", text: constant },
            })
          }
        >
          <Search size={13} />
          Find constant in binary
        </button>
      )}
    </section>
  );
}
