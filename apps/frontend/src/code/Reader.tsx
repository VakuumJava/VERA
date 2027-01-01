import { memo, useEffect, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppearance } from "../lib/appearance";
import { useWorkspace } from "../lib/store";
import type { CodeToken, FunctionDetail } from "../lib/types";
import { useNotes } from "../edits/annotations";
import { useKeyLabel } from "../lib/keymap";
import { lineForAddress, opValue, functionValues } from "../values/values";
import { parameterFor } from "../values/arguments";
import { ArgumentSource } from "../values/ArgumentSource";
import { useListingWindow } from "./useListingWindow";
import { inspectToken, isRelated, type ReaderLine } from "./reader";
import { tokenFunction } from "./selection";
import { revealSourceLine } from "./revealSourceLine";

export const Reader = memo(function Reader({
  fn,
  lines,
}: {
  fn: FunctionDetail;
  lines: ReaderLine[];
}) {
  const state = useWorkspace(
    useShallow((s) => ({
      inspection: s.inspection,
      address: s.address,
      selectedOp: s.selectedOp,
      paneRequest: s.paneRequest,
      preview: s.preview,
      set: s.set,
      showPane: s.showPane,
    })),
  );
  const notes = useNotes();
  const commentKey = useKeyLabel("comment");
  const comment = notes.get(fn.address)?.comment;
  const current = state.inspection;
  const values = functionValues(fn);
  const node = current?.valueId ? values.nodes.get(current.valueId) : undefined;
  const parameter = parameterFor(fn, node, current?.token);
  const constant = current?.valueId
    ? fn.values[current.valueId]?.value
    : undefined;
  const root = useRef<HTMLDivElement>(null);
  const selected =
    state.paneRequest?.line ??
    current?.token?.line ??
    lineForAddress(fn, state.address, state.selectedOp);
  const codeSize = useAppearance((s) => s.codeSize);
  const selectedIndex = useMemo(
    () => (selected ? lines.findIndex((l) => l.line === selected) : -1),
    [selected, lines],
  );
  const range = useListingWindow<HTMLDivElement>(
    root,
    lines.length,
    selectedIndex,
    codeSize * 1.9,
    20,
  );
  const ops = useMemo(
    () => new Map(fn.operations.map((op) => [op.id, op])),
    [fn],
  );
  function exampleFor(token: CodeToken) {
    const key =
      token.value_id ??
      (token.text === "return" && token.operation_id
        ? opValue(ops.get(token.operation_id))?.id
        : undefined);
    if (key && !fn.values[key]?.value) return state.preview?.values.get(key);
  }
  useEffect(() => {
    if (parameter)
      return revealSourceLine(root.current, ".reader-current", ".code-picked");
    const row = root.current?.querySelector<HTMLElement>(".reader-current");
    if (!row || !root.current) return;
    const viewport = root.current.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < viewport.top + 8 || rect.bottom > viewport.bottom - 8)
      row.scrollIntoView({ block: "center", inline: "nearest" });
  }, [selected, fn, state.paneRequest, parameter]);
  const render = (text: string, t: CodeToken, index: number) => {
    const selectedToken = current?.token;
    const here =
      selectedToken?.line === t.line && selectedToken.column === t.column;
    const className = `code-${t.kind}${isRelated(t, current) ? " code-related" : ""}${here ? " code-picked" : ""}`;
    const op = t.operation_id ? ops.get(t.operation_id) : null;
    const fact = t.value_id ? fn.values[t.value_id] : null;
    const callee = tokenFunction(fn, t);
    const jump = !!callee && !callee.external;
    const title = [
      text !== t.text ? t.text : null,
      jump
        ? "Go to function"
        : t.role === "write"
          ? "Assigned here"
          : t.role === "read"
            ? "Read here"
            : t.role === "declaration"
              ? "Declaration"
              : null,
      fact?.value || fact?.expression || fact?.status,
      exampleFor(t) ? "Example " + exampleFor(t) : null,
      op?.opcode,
      t.address,
    ]
      .filter(Boolean)
      .join(" · ");
    return t.kind === "variable" ||
      t.value_id ||
      t.operation_id ||
      t.address ? (
      <button
        key={index}
        className={className}
        data-role={t.role}
        data-column={t.column}
        data-value={t.value_id}
        data-peek={callee?.address}
        title={callee ? undefined : title}
        aria-label={jump ? `${text}, go to function` : undefined}
        onClick={() => inspectToken(fn, t)}
      >
        {text}
      </button>
    ) : (
      <span key={index} className={className}>
        {text}
      </span>
    );
  };
  return (
    <>
      <div
        className="reader scroll-pane"
        ref={root}
        aria-label="Readable pseudocode"
      >
        {fn.warnings.map((w) => (
          <p key={w} className="value-limit">
            {w}
          </p>
        ))}
        {comment && (
          <button
            className="reader-note reader-note--function"
            title={`Edit this comment · ${commentKey}`}
            onClick={() =>
              state.set({ prompt: { kind: "comment", address: fn.address } })
            }
          >
            {comment}
          </button>
        )}
        {range.before > 0 && (
          <div aria-hidden style={{ height: range.before }} />
        )}
        {lines.slice(range.begin, range.end).map((row, index) => {
          const labels = new Set<string>();
          if (state.preview) {
            for (const part of row.parts) {
              const t = part.token;
              if (!t || (t.kind !== "variable" && t.text !== "return"))
                continue;
              const value = exampleFor(t);
              if (value) labels.add(part.text + " = " + value);
            }
          }
          const addresses = Array.from(
            new Set(row.tokens.map((t) => t.address).filter((v) => v !== null)),
          );
          const address =
            addresses.find((a) => a === state.address) ?? addresses[0];
          const noted = addresses.filter(
            (a) => a !== fn.address && notes.get(a)?.comment,
          );
          return (
            <div
              className={`reader-row${selected === row.line ? " reader-current" : ""}`}
              key={row.line}
              ref={range.measure}
              data-index={range.begin + index}
              data-line={row.line}
              data-at={address ?? ""}
            >
              {address ? (
                <button
                  className="reader-number"
                  title={"Show assembly · " + addresses.join(" · ")}
                  aria-label={`Show assembly for line ${row.line}`}
                  onClick={() => {
                    state.set({
                      address,
                      inspection: null,
                      selectedOp:
                        row.tokens.find((t) => t.address === address)
                          ?.operation_id ?? null,
                    });
                    state.showPane("assembly");
                  }}
                >
                  {row.line}
                </button>
              ) : (
                <span className="reader-number">{row.line}</span>
              )}
              <code>
                {row.parts.map((p, i) =>
                  p.token ? render(p.text, p.token, i) : p.text,
                )}
                {current?.token?.line === row.line &&
                  (parameter ? (
                    <ArgumentSource fn={fn} parameter={parameter} inline />
                  ) : current.token.kind === "variable" && constant ? (
                    <span className="inline-fact">
                      {BigInt(constant).toString()} · {constant}
                    </span>
                  ) : null)}
                {labels.size > 0 && (
                  <span className="sample-label">
                    {Array.from(labels).join(" · ")}
                  </span>
                )}
                {noted.map((a) => (
                  <button
                    key={a}
                    className="reader-note"
                    title={`${a} · edit this comment`}
                    onClick={() =>
                      state.set({ prompt: { kind: "comment", address: a } })
                    }
                  >
                    {`// ${notes.get(a)!.comment}`}
                  </button>
                ))}
              </code>
            </div>
          );
        })}
        {range.after > 0 && <div aria-hidden style={{ height: range.after }} />}
      </div>
      {parameter && <ArgumentSource fn={fn} parameter={parameter} peek />}
    </>
  );
});
