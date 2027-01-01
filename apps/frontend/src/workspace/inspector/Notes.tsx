import { useEffect, useState } from "react";
import { Bookmark, MessageSquare, Save } from "lucide-react";
import { useAnnotate } from "../../edits/annotations";
import { notify } from "../../lib/notice";
import type { FunctionDetail } from "../../lib/types";
import { BusyButton, ErrorState } from "../../ui/Common";

/** The reader's own name, note and bookmark for the open function. */
export function Notes({ fn }: { fn: FunctionDetail }) {
  const { annotation } = fn;
  const saving = useAnnotate();
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [bookmark, setBookmark] = useState(false);
  useEffect(() => {
    setName(annotation?.name ?? "");
    setComment(annotation?.comment ?? "");
    setBookmark(!!annotation?.bookmark);
  }, [annotation]);
  const save = () =>
    saving.mutate(
      {
        address: fn.address,
        change: { name: name || null, comment, bookmark },
      },
      { onSuccess: () => notify("Annotation saved") },
    );
  return (
    <form
      className="notes-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h3>
        <MessageSquare size={14} /> Workspace annotations
      </h3>
      <label className="field-label">
        Display name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          pattern="[a-zA-Z_][a-zA-Z0-9_]*"
          placeholder={fn.name}
        />
      </label>
      <p className="field-help">
        A workspace alias. RAW IDA symbols stay unchanged.
      </p>
      <label className="field-label">
        Research notes
        <textarea
          rows={9}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Record observations, hypotheses and next steps…"
        />
      </label>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={bookmark}
          onChange={(e) => setBookmark(e.target.checked)}
        />
        <Bookmark size={14} /> Bookmark this function
      </label>
      <BusyButton className="primary" busy={saving.isPending} type="submit">
        <Save size={14} /> Save annotation
      </BusyButton>
      {saving.isError && <ErrorState error={saving.error} />}
    </form>
  );
}
