import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  CornerDownRight,
  LoaderCircle,
  RefreshCw,
  Box,
} from "lucide-react";
import { useFunctions, useFunctionAt } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail } from "../lib/types";
import { copyText } from "../lib/clipboard";
import {
  bindArgument,
  callerEntry,
  directSites,
  type Parameter,
} from "./arguments";
import { valueFormats } from "./values";
import { BitScene } from "./BitScene";
import { CallerPreview } from "./CallerPreview";

type SourceProps = {
  fn: FunctionDetail;
  parameter: Parameter;
  inline?: boolean;
  peek?: boolean;
};

// READ and the inspector share one React Query entry with normal navigation.
// Changing a parameter at this call never triggers another decompilation.
export function ArgumentSource({ fn, parameter, inline, peek }: SourceProps) {
  const [bits, showBits] = useState(false);
  const sites = useMemo(() => directSites(fn), [fn]);
  const selection = useWorkspace((s) => s.callSite);
  const index = Math.max(
    0,
    sites.findIndex((s) => s.from === selection),
  );
  const site = sites[index];
  const functions = useFunctions();
  const entry = useMemo(
    () =>
      site && (site.function_address || functions.data || functions.isError)
        ? callerEntry(site, functions.data ?? [])
        : null,
    [site, functions.data, functions.isError],
  );
  const query = useFunctionAt(entry);
  const caller = query.data;
  const binding = useMemo(
    () =>
      caller && site ? bindArgument(fn, parameter, site, caller) : undefined,
    [fn, parameter, site, caller],
  );
  const set = useWorkspace((s) => s.set);
  const navigate = useWorkspace((s) => s.navigate);
  const value = binding?.value;
  const formatted = value ? valueFormats(value, parameter.size * 8) : null;
  const decimal =
    formatted &&
    (/^(?:u|unsigned|byte|word|dword|qword|size_t|bool)/i.test(parameter.type)
      ? formatted.unsigned
      : formatted.signed);
  const name =
    caller?.annotation?.name || caller?.name || site?.name || "caller";
  const token = binding?.token;
  function jump() {
    if (!caller || !binding?.call) return;
    navigate(caller.address, {
      address: site.from,
      selectedOp: binding.call.id,
      line: token?.line ?? binding.line,
      mode: "READ",
      inspection: binding.operand
        ? { valueId: binding.operand.id, token }
        : null,
    });
  }
  if (peek)
    return caller && binding?.call && binding.line ? (
      <CallerPreview
        caller={caller}
        line={token?.line ?? binding.line}
        token={token}
        jump={jump}
      />
    ) : null;
  if (!site)
    return inline ? (
      <span className="inline-fact muted">input · no direct caller</span>
    ) : (
      <p className="value-limit">
        Argument {parameter.index + 1} of <code>{fn.name}</code>. No direct
        calls were found in this file. The value is unknown.
      </p>
    );
  if (inline)
    return (
      <button
        type="button"
        disabled={!binding?.call}
        className="inline-fact"
        onClick={jump}
        title={`Open ${name} at ${site.from}`}
      >
        <CornerDownRight size={13} />
        {query.isPending ? (
          "Reading caller…"
        ) : (
          <>
            <b>{decimal ?? binding?.expression ?? "Unknown"}</b>{" "}
            {value && <span>{value}</span>}
            <span>from {name}</span>
            {sites.length > 1 && (
              <small>
                {index + 1}/{sites.length}
              </small>
            )}
            <ArrowUpRight size={12} />
          </>
        )}
      </button>
    );
  const change = (direction: number) =>
    set({
      callSite: sites[(index + direction + sites.length) % sites.length].from,
    });
  return (
    <div className="argument-source">
      {sites.length > 1 && (
        <div className="caller-picker">
          <button
            className="icon-button"
            onClick={() => change(-1)}
            aria-label="Previous call site"
          >
            <ChevronLeft size={15} />
          </button>
          <select
            aria-label="Call site"
            value={site.from}
            onChange={(e) =>
              set({ callSite: sites[e.currentTarget.selectedIndex].from })
            }
          >
            {sites.map((s, i) => (
              <option key={s.from} value={s.from}>
                {i + 1}/{sites.length} · {s.name || "Caller"} · {s.from}
              </option>
            ))}
          </select>
          <button
            className="icon-button"
            onClick={() => change(1)}
            aria-label="Next call site"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}
      <div className="provided-value" aria-live="polite">
        <span className="passed-by">
          Passed by <strong>{name}</strong>
        </span>
        {query.isPending ? (
          <span className="caller-loading">
            <LoaderCircle className="spin" size={15} /> Reading call at{" "}
            {site.from}…
          </span>
        ) : query.isError ? (
          <div className="caller-error" role="alert">
            <p>{query.error.message}</p>
            <button onClick={() => void query.refetch()}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        ) : (
          <div key={site.from} className="passed-body">
            {value && decimal != null ? (
              <div className="passed-number">
                <button
                  title="Copy decimal value"
                  onClick={() => void copyText(decimal, "Decimal value")}
                >
                  <code>{decimal}</code>
                  <Copy size={13} />
                </button>
                <button
                  className="number-hex"
                  title="Copy hexadecimal value"
                  onClick={() => void copyText(value, "Hex value")}
                >
                  <code>{value}</code>
                  <Copy size={13} />
                </button>
                <button
                  className="icon-button toggle-bits"
                  aria-expanded={bits}
                  title="Inspect bits"
                  aria-label="Show argument bits"
                  onClick={() => showBits((v) => !v)}
                >
                  <Box size={16} />
                </button>
              </div>
            ) : (
              <code className="passed-expression">
                {binding?.expression || "Unknown value"}
              </code>
            )}
            {bits && value && (
              <BitScene value={value} width={parameter.size * 8} compact />
            )}
            {binding?.widthNote && (
              <small className="width-note">{binding.widthNote}</small>
            )}
            {formatted && formatted.unsigned !== formatted.signed && (
              <small>
                {formatted.signed} signed · {formatted.unsigned} unsigned
              </small>
            )}
            {binding?.reason ? (
              <p className="value-limit">{binding.reason}</p>
            ) : (
              !value && (
                <p>
                  The caller passes an expression. Open the call to inspect its
                  inputs.
                </p>
              )
            )}
            {binding?.call && (
              <button
                className="call-location"
                aria-label={`Open call in ${name} at ${site.from}`}
                onClick={jump}
              >
                <span>
                  <span>
                    <code>{name}</code>{" "}
                    {binding.line ? "· line " + binding.line : ""}
                  </span>
                  <span>
                    <code>{site.from}</code> <ArrowUpRight size={14} />
                  </span>
                </span>
                <code>
                  {binding.code ||
                    caller?.instructions.find((i) => i.address === site.from)
                      ?.text ||
                    "Open call"}
                </code>
              </button>
            )}
          </div>
        )}
      </div>
      <div className="caller-caption">
        Argument {parameter.index + 1} ·{" "}
        {sites.length === 1
          ? "1 direct call found"
          : `at this call only · ${sites.length} direct calls`}
      </div>
    </div>
  );
}
