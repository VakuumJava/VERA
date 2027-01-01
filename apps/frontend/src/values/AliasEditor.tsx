import { useState } from "react";
import { Check, Edit3, X } from "lucide-react";
import type { CodeToken, FunctionDetail } from "../lib/types";
import { aliasKey, useNames } from "../code/reader";
import { renameVariable } from "../edits/names";

/** The name of a variable, and a field to change it in the READ view. */
export function AliasEditor({
  fn,
  token,
  binaryId,
}: {
  fn: FunctionDetail;
  token: CodeToken;
  binaryId: string;
}) {
  const key = aliasKey(binaryId, fn, token);
  const names = useNames((s) => s.names);
  const [name, setName] = useState<string | null>(null);
  const display = names[key] || token.text;
  const conflict =
    !!name &&
    fn.line_map.some(
      (other) =>
        other.kind === "variable" &&
        other.symbol_id !== token.symbol_id &&
        (names[aliasKey(binaryId, fn, other)] ?? other.text) === name,
    );
  return name === null ? (
    <div className="value-name">
      <h3 className="mono">{display}</h3>
      <button
        className="icon-button"
        title="Rename in READ view"
        aria-label="Rename variable"
        onClick={() => setName(display)}
      >
        <Edit3 size={13} />
      </button>
      {names[key] && <span className="alias-note">RAW · {token.text}</span>}
    </div>
  ) : (
    <form
      className="alias-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (conflict) return;
        void renameVariable(key, name === token.text ? "" : name, token.text);
        setName(null);
      }}
    >
      <div>
        <input
          autoFocus
          aria-label="Variable display name"
          className="mono"
          value={name}
          pattern="[a-zA-Z_][a-zA-Z0-9_]*"
          maxLength={64}
          placeholder={token.text}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setName(null);
          }}
        />
        <button
          className="icon-button"
          type="submit"
          aria-label="Apply variable name"
          disabled={conflict}
        >
          <Check size={15} />
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="Cancel variable name"
          onClick={() => setName(null)}
        >
          <X size={14} />
        </button>
      </div>
      {conflict ? (
        <p role="alert" className="warning">
          Another variable already uses this name.
        </p>
      ) : (
        <p>
          Shown in READ. Clear to restore <code>{token.text}</code>.
        </p>
      )}
    </form>
  );
}
