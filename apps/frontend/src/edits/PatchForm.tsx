import { useEffect, useState } from "react";
import { ArrowRight, Check, LoaderCircle, Undo2 } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Address } from "../lib/types";
import { Asm } from "../code/Asm";
import { BusyButton, ErrorState, Loading } from "../ui/Common";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import {
  type CodeChange,
  type CodeOptions,
  type CodeRow,
  patch,
  revert,
  usePatches,
} from "./patches";

export function useSettled<T>(value: T, delay: number) {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => settle(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export const count = (length: number) =>
  `${length} ${length === 1 ? "byte" : "bytes"}`;

export const fromHex = (text: string) =>
  Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));

export function Listing({ rows, label }: { rows: CodeRow[]; label: string }) {
  return (
    <div className="code-side">
      <h4>{label}</h4>
      <ol>
        {rows.map((row) => (
          <li key={row.address}>
            <code title={row.address}>{row.bytes}</code>
            <span className="mono">
              <Asm text={row.text} />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// Change one instruction: a ready-made edit, or typed code. Both show the old
// and the new bytes, decoded again, before anything is saved.
export function PatchForm({
  address,
  close,
}: {
  address: Address;
  close: () => void;
}) {
  const id = useWorkspace((s) => s.binaryId);
  const { data: runs } = usePatches();
  const state = runs?.map((run) => run.offset + run.bytes).join() ?? "";
  const options = useQuery({
    queryKey: ["code", id, address, state],
    queryFn: ({ signal }) =>
      api<CodeOptions>(`/binaries/${id}/code`, {
        method: "POST",
        signal,
        body: JSON.stringify({ address }),
      }),
    retry: false,
    staleTime: Infinity,
  });
  const [chosen, choose] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const typed = useSettled(text?.trim() ?? "", 220);
  const current = options.data?.current.text ?? "";
  const custom = chosen === null && !!typed && typed !== current;
  const assembled = useQuery({
    queryKey: ["assemble", id, address, state, typed],
    queryFn: ({ signal }) =>
      api<CodeChange>(`/binaries/${id}/code`, {
        method: "POST",
        signal,
        body: JSON.stringify({ address, text: typed }),
      }),
    enabled: custom && !!options.data,
    retry: false,
    staleTime: Infinity,
  });
  const change: CodeChange | undefined = chosen
    ? options.data?.options.find((o) => o.id === chosen)
    : custom
      ? assembled.data
      : undefined;
  const settled = (text?.trim() ?? "") === typed;
  const applying = useMutation({
    mutationFn: async (next: CodeChange) =>
      patch(
        [{ offset: Number(options.data!.offset), bytes: fromHex(next.bytes) }],
        `code at ${address}`,
      ),
    onSuccess: () => {
      close();
      useWorkspace.getState().set({
        notice: `Changed ${address}. The imported file is untouched.`,
      });
    },
  });
  const start = Number(options.data?.offset ?? -1);
  const length = Math.max(
    fromHex(
      (change?.bytes ?? options.data?.current.bytes ?? "").replace(/ /g, ""),
    ).length,
    1,
  );
  const covered = (runs ?? []).filter(
    (run) =>
      start >= 0 &&
      Number(run.offset) < start + length &&
      Number(run.offset) + run.length > start,
  );
  const restoring = useMutation({
    mutationFn: () => revert(covered),
    onSuccess: close,
  });
  if (options.isPending)
    return (
      <div className="edit-form">
        <Loading>Reading the instruction…</Loading>
      </div>
    );
  if (options.isError)
    return (
      <div className="edit-form">
        <ErrorState error={options.error} />
      </div>
    );
  const same =
    !!change &&
    change.bytes ===
      change.replaces.map((r) => r.bytes.replace(/ /g, "")).join("");
  return (
    <form
      className="edit-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (change && !same && settled) applying.mutate(change);
      }}
    >
      <label className="field-label" htmlFor="patch-code">
        Instruction
      </label>
      <input
        id="patch-code"
        className="mono"
        autoFocus
        spellCheck={false}
        autoComplete="off"
        maxLength={2000}
        value={text ?? current}
        aria-invalid={(custom && assembled.isError) || undefined}
        aria-describedby="patch-hint"
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          choose(null);
          setText(e.target.value);
        }}
      />
      <p id="patch-hint" className="field-help">
        Intel syntax with numeric addresses. A semicolon separates instructions.
      </p>
      <div className="edit-options" role="group" aria-label="Ready changes">
        {options.data.options.map((option) => (
          <button
            type="button"
            key={option.id}
            aria-pressed={chosen === option.id}
            onClick={() => choose(chosen === option.id ? null : option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {custom && assembled.isError ? (
        <p role="alert" className="value-limit">
          {assembled.error.message}
        </p>
      ) : change ? (
        <div className="code-change" aria-live="polite">
          <Listing label="Now" rows={change.replaces} />
          <ArrowRight size={16} aria-hidden="true" />
          <Listing label="After" rows={change.listing} />
          {change.padding > 0 && (
            <p>
              {count(change.padding)} of padding keep the next instruction
              whole.
            </p>
          )}
        </div>
      ) : (
        <div className="code-change">
          {custom ? (
            <p>
              <LoaderCircle size={14} className="spin" /> Assembling…
            </p>
          ) : (
            <Listing label="Now" rows={[options.data.current]} />
          )}
        </div>
      )}
      {(applying.isError || restoring.isError) && (
        <p role="alert" className="value-limit">
          {(applying.error ?? restoring.error)?.message}
        </p>
      )}
      <div className="modal-actions">
        {covered.length > 0 ? (
          <BusyButton
            type="button"
            busy={restoring.isPending}
            onClick={() => restoring.mutate()}
          >
            <Undo2 size={14} /> Original bytes
          </BusyButton>
        ) : (
          <span className="muted">
            The imported file and its analysis stay as they are.
          </span>
        )}
        <BusyButton
          className="primary"
          type="submit"
          disabled={!change || same || !settled}
          busy={applying.isPending}
        >
          <Check size={15} /> {same ? "No change" : "Apply"}
        </BusyButton>
      </div>
    </form>
  );
}
