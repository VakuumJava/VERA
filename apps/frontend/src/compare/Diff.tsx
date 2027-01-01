import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, UnfoldVertical } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ErrorState, Loading } from "../ui/Common";
import type { FunctionDetail } from "../lib/types";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import { type DiffRow, diffLines, diffWords, foldRows } from "./diff";
import { type Match, type Side, matched } from "./types";

export const useBody = (binary: string, side: Side | null) =>
  useQuery({
    queryKey: ["function", binary, side?.address ?? null],
    queryFn: () =>
      api<FunctionDetail>(`/binaries/${binary}/functions/${side!.address}`),
    enabled: !!side,
    staleTime: Infinity,
    retry: false,
  });

// Addresses move with every build. They stay visible, but a line that only
// moved is not reported as changed.
export const listing = (fn: FunctionDetail | undefined, form: "c" | "asm") =>
  !fn
    ? []
    : form === "c"
      ? fn.pseudocode
          .replace(/\r\n/g, "\n")
          .split("\n")
          .map((line) => line.trimEnd())
          .filter(Boolean)
      : fn.instructions.map((i) => i.text);

export const relocated = (line: string) =>
  line.replace(
    /\b(sub|loc|locret|off|unk|byte|word|dword|qword|xmmword|asc|stru|LABEL)_[0-9A-Fa-f]+\b/g,
    "$1_",
  );

export const Line = memo(function Line({
  row,
  a,
  b,
}: {
  row: DiffRow;
  a: string[];
  b: string[];
}) {
  const left = "left" in row ? a[row.left] : null,
    right = "right" in row ? b[row.right] : null;
  const words =
    row.kind === "changed" ? diffWords(left ?? "", right ?? "") : null;
  const text = (line: string | null, ranges?: [number, number][]) => {
    if (line === null || !ranges) return line;
    const parts: React.ReactNode[] = [];
    let at = 0;
    for (const [from, to] of ranges) {
      if (from > at) parts.push(line.slice(at, from));
      parts.push(<mark key={from}>{line.slice(from, to)}</mark>);
      at = to;
    }
    parts.push(line.slice(at));
    return parts;
  };
  return (
    <div className="diff-line" data-kind={row.kind}>
      <span>{"left" in row ? row.left + 1 : ""}</span>
      <code title={left ?? undefined}>{text(left, words?.left)}</code>
      <span>{"right" in row ? row.right + 1 : ""}</span>
      <code title={right ?? undefined}>{text(right, words?.right)}</code>
    </div>
  );
});

/** Two versions of one function side by side. */
export function Diff({
  match,
  left,
  right,
}: {
  match: Match;
  left: string;
  right: string;
}) {
  const [form, setForm] = useState<"c" | "asm">("c");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const before = useBody(left, match.left),
    after = useBody(right, match.right);
  useEffect(() => setOpen(new Set()), [form]);
  const a = useMemo(() => listing(before.data, form), [before.data, form]),
    b = useMemo(() => listing(after.data, form), [after.data, form]);
  const diff = useMemo(
    () => diffLines(a.map(relocated), b.map(relocated)),
    [a, b],
  );
  const folded = useMemo(() => {
    const parts = foldRows(diff.rows);
    return parts.flatMap((part) =>
      "hidden" in part && open.has(part.from)
        ? diff.rows
            .slice(part.from, part.from + part.hidden)
            .map((row, i) => ({ row, index: part.from + i }))
        : [part],
    );
  }, [diff, open]);
  const root = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: folded.length,
    getScrollElement: () => root.current,
    estimateSize: () => 24,
    overscan: 20,
  });
  const error = before.error ?? after.error;
  const waiting =
    (match.left && before.isPending) || (match.right && after.isPending);
  const openIn = (binary: string, side: Side) => {
    const state = useWorkspace.getState();
    if (state.binaryId !== binary) state.selectBinary(binary);
    useWorkspace.getState().navigate(side.address);
  };
  const changed = diff.rows.filter((r) => r.kind !== "same").length;
  return (
    <section className="compare-diff" aria-label="Code difference">
      <header>
        <div className="segmented" role="tablist" aria-label="Compared text">
          <button
            role="tab"
            aria-selected={form === "c"}
            onClick={() => setForm("c")}
          >
            C
          </button>
          <button
            role="tab"
            aria-selected={form === "asm"}
            onClick={() => setForm("asm")}
          >
            Assembly
          </button>
        </div>
        <span>
          {match.method && (matched[match.method] ?? match.method)}
          {match.left && match.right && !waiting && !changed
            ? form === "c"
              ? " · same C apart from addresses"
              : " · same instructions apart from addresses"
            : ""}
        </span>
        {(["left", "right"] as const).map((side) => {
          const info = match[side];
          return info ? (
            <button
              key={side}
              onClick={() => openIn(side === "left" ? left : right, info)}
            >
              Open {side === "left" ? "before" : "after"}{" "}
              <ArrowUpRight size={13} />
            </button>
          ) : null;
        })}
      </header>
      <div className="diff-names">
        {(["left", "right"] as const).map((side) => (
          <div key={side}>
            {match[side] ? (
              <>
                <strong>{match[side].name}</strong>
                <small>
                  {match[side].instructions} instructions · {match[side].blocks}{" "}
                  {match[side].blocks === 1 ? "block" : "blocks"}
                </small>
              </>
            ) : (
              <span className="muted">Not in this file</span>
            )}
          </div>
        ))}
      </div>
      {error ? (
        <ErrorState error={error} />
      ) : waiting ? (
        <Loading>Reading both functions…</Loading>
      ) : (
        <div className="scroll-pane diff-lines" ref={root} tabIndex={0}>
          {!diff.complete && (
            <p className="space-note">
              These versions differ too much for an exact line match. Lines
              after the first difference are shown as replaced.
            </p>
          )}
          <div style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((item) => {
              const part = folded[item.index];
              return (
                <div
                  key={item.key}
                  className="diff-slot"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  {"hidden" in part ? (
                    <button
                      className="diff-fold"
                      onClick={() => setOpen(new Set(open).add(part.from))}
                    >
                      <UnfoldVertical size={13} /> {part.hidden} equal lines
                    </button>
                  ) : (
                    <Line row={part.row} a={a} b={b} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
