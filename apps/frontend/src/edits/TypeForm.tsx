import { useMemo, useRef, useState } from "react";
import { Check, Eraser } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import type { Address } from "../lib/types";
import { BusyButton, ErrorState } from "../ui/Common";
import { useFunctionAt, useFunctions } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { noTypes, saveTypes, useTypes } from "./userTypes";

/** Your own type for a function or a variable. IDA decompiles with it. */
export function TypeForm({
  address,
  name,
  variable,
  close,
}: {
  address: Address;
  name: string;
  variable?: string;
  close: () => void;
}) {
  const types = useTypes();
  const listed = useFunctions().data?.find((f) => f.address === address);
  const detail = useFunctionAt(variable ? address : null).data;
  const [tab, setTab] = useState<"type" | "declarations">("type");
  const [text, setText] = useState<string | null>(null);
  const [declarations, setDeclarations] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const saved = types.data ?? noTypes;
  const own = variable
    ? saved.variables[address]?.[variable]?.type
    : saved.functions[address];
  // The declaration IDA printed is the best starting point for a variable.
  const printed = useMemo(() => {
    if (!variable || !detail) return "";
    const token = detail.line_map.find(
      (t) => t.role === "declaration" && t.text === variable,
    );
    const line = token && detail.pseudocode.split("\n")[token.line - 1];
    if (!line) return "";
    const suffix = line.slice(token!.end_column - 1).match(/^(?:\[[^\]]*\])+/);
    return line.slice(0, token!.column - 1).trim() + (suffix?.[0] ?? "");
  }, [detail, variable]);
  const start = own ?? (variable ? printed : (listed?.signature ?? ""));
  const value = text ?? start;
  const structures = declarations ?? saved.declarations;
  const saving = useMutation({
    mutationFn: (original: boolean) =>
      saveTypes(
        (next) => {
          next.declarations = structures;
          if (variable) {
            const rows = { ...next.variables[address] };
            if (original) delete rows[variable];
            else if (text !== null && text.trim() !== own)
              rows[variable] = { type: text.trim() };
            next.variables[address] = rows;
          } else if (original) delete next.functions[address];
          else if (text !== null) next.functions[address] = text.trim();
          return next;
        },
        `type of ${variable ?? name}`,
      ),
    onSuccess: (notes) => {
      close();
      useWorkspace.getState().set({
        notice: notes.length
          ? notes.join(" ")
          : "Types saved. C now uses them in this project.",
      });
    },
  });
  const changed =
    (text !== null && text.trim() !== start) ||
    structures !== saved.declarations;
  if (types.isError)
    return (
      <div className="edit-form">
        <ErrorState error={types.error} />
      </div>
    );
  return (
    <form
      className="edit-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && value.trim()) saving.mutate(false);
      }}
    >
      <div className="segmented" role="tablist" aria-label="Kind of type">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "type"}
          onClick={() => setTab("type")}
        >
          {variable ? "Variable" : "Function"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "declarations"}
          onClick={() => setTab("declarations")}
        >
          Structures and enums
        </button>
      </div>
      {tab === "type" ? (
        <>
          <textarea
            key="type"
            ref={field}
            autoFocus
            className="mono"
            rows={variable ? 2 : 4}
            spellCheck={false}
            maxLength={2000}
            aria-label={variable ? `Type of ${variable}` : `Type of ${name}`}
            value={value}
            onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <p className="field-help">
            {variable ? (
              <>
                One C type for <code>{variable}</code>, for example{" "}
                <code>struct packet *</code> or <code>char[64]</code>.
              </>
            ) : (
              <>
                A C function type with its calling convention and parameter
                names. Callers use it too.
              </>
            )}
          </p>
        </>
      ) : (
        <>
          <textarea
            key="declarations"
            autoFocus
            className="mono"
            rows={11}
            spellCheck={false}
            maxLength={65536}
            aria-label="C declarations"
            placeholder={
              "struct packet {\n  unsigned int size;\n  unsigned char data[64];\n};"
            }
            value={structures}
            onChange={(e) => setDeclarations(e.target.value)}
          />
          <p className="field-help">
            Shared by every type in this file. Names the program already has
            cannot be redefined.
          </p>
        </>
      )}
      {saving.isError && (
        <p role="alert" className="value-limit">
          {saving.error.message}
        </p>
      )}
      <div className="modal-actions">
        {own ? (
          <button
            type="button"
            disabled={saving.isPending}
            onClick={() => saving.mutate(true)}
          >
            <Eraser size={14} /> Original type
          </button>
        ) : (
          <span className="muted">
            {saving.isPending
              ? "IDA is reading the types…"
              : "IDA checks it first."}
          </span>
        )}
        <BusyButton
          className="primary"
          type="submit"
          disabled={!changed || !value.trim()}
          busy={saving.isPending}
        >
          <Check size={15} /> Save
        </BusyButton>
      </div>
    </form>
  );
}
