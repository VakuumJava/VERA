import { useEffect, useState } from "react";
import { Check, Eraser } from "lucide-react";
import { useWorkspace, type Prompt } from "../lib/store";
import { BusyButton, Modal } from "../ui/Common";
import { ShortcutSheet } from "../workspace/ShortcutSheet";
import { renameVariable } from "./names";
import { useAnnotate, useNotes } from "./annotations";
import { PatchForm } from "./PatchForm";
import { SignatureView } from "./SignatureView";
import { TypeForm } from "./TypeForm";

export function Prompts() {
  const prompt = useWorkspace((s) => s.prompt);
  // The dialog keeps its content while it closes.
  const [shown, setShown] = useState<Prompt | null>(prompt);
  useEffect(() => {
    if (prompt) setShown(prompt);
  }, [prompt]);
  const active = prompt ?? shown;
  const close = () => useWorkspace.getState().set({ prompt: null });
  if (!active) return null;
  const text = {
    rename: [
      "Rename function",
      "Used across this project. IDA's own symbol stays in RAW.",
    ],
    variable: [
      "Rename variable",
      "Changes the reading view and is saved with the project.",
    ],
    comment: [
      "Comment",
      "Shown next to this address in C, assembly and the graph.",
    ],
    type: [
      active.kind === "type"
        ? `Type of ${active.variable ?? active.name}`
        : "Type",
      "Applies to this file in this project. Function search keeps the original C.",
    ],
    patch: [
      "Change instruction",
      active.kind === "patch" ? `Code at ${active.address}` : "",
    ],
    signature: [
      "Byte signature",
      "Finds the same code in other builds. Open bytes are addresses that move.",
    ],
    shortcuts: [
      "Keyboard shortcuts",
      "Single keys work outside text fields, in any keyboard layout.",
    ],
  }[active.kind];
  return (
    <Modal
      open={!!prompt}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={text[0]}
      description={text[1]}
    >
      {active.kind === "shortcuts" ? (
        <ShortcutSheet />
      ) : active.kind === "comment" ? (
        <CommentForm
          key={active.address}
          address={active.address}
          close={close}
        />
      ) : active.kind === "type" ? (
        <TypeForm
          key={active.address + (active.variable ?? "")}
          address={active.address}
          name={active.name}
          variable={active.variable}
          close={close}
        />
      ) : active.kind === "patch" ? (
        <PatchForm
          key={active.address}
          address={active.address}
          close={close}
        />
      ) : active.kind === "signature" ? (
        <SignatureView
          key={active.address + active.length}
          address={active.address}
          length={active.length}
          name={active.name}
        />
      ) : (
        <NameForm
          key={active.kind === "variable" ? active.key : active.address}
          prompt={active}
          close={close}
        />
      )}
    </Modal>
  );
}

function NameForm({
  prompt,
  close,
}: {
  prompt: Extract<Prompt, { kind: "rename" | "variable" }>;
  close: () => void;
}) {
  const [name, setName] = useState(prompt.name);
  const annotate = useAnnotate();
  const conflict = prompt.kind === "variable" && prompt.taken.includes(name);
  const save = (value: string) => {
    if (prompt.kind === "variable") {
      void renameVariable(
        prompt.key,
        value === prompt.original ? "" : value,
        prompt.original,
      );
      close();
      return;
    }
    annotate.mutate(
      { address: prompt.address, change: { name: value || null } },
      { onSuccess: close },
    );
  };
  return (
    <form
      className="prompt-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!conflict) save(name.trim());
      }}
    >
      <input
        autoFocus
        className="mono"
        aria-label="New name"
        value={name}
        maxLength={prompt.kind === "variable" ? 64 : 120}
        aria-invalid={conflict || undefined}
        required
        pattern="[a-zA-Z_][a-zA-Z0-9_]*"
        title="Letters, digits and underscores. The first character is not a digit."
        spellCheck={false}
        autoComplete="off"
        onFocus={(e) => e.target.select()}
        onChange={(e) => setName(e.target.value)}
      />
      {conflict ? (
        <p role="alert" className="warning">
          Another variable already uses this name.
        </p>
      ) : (
        <code className="muted">
          {prompt.kind === "variable" ? prompt.original : prompt.address}
        </code>
      )}
      <div className="modal-actions">
        <button type="button" onClick={() => save("")}>
          <Eraser size={14} /> Original name
        </button>
        <BusyButton
          className="primary"
          type="submit"
          disabled={conflict}
          busy={annotate.isPending}
        >
          <Check size={15} /> Rename
        </BusyButton>
      </div>
    </form>
  );
}

function CommentForm({
  address,
  close,
}: {
  address: `0x${string}`;
  close: () => void;
}) {
  const stored = useNotes().get(address)?.comment ?? "";
  const [text, setText] = useState(stored);
  const annotate = useAnnotate();
  const save = () =>
    annotate.mutate(
      { address, change: { comment: text.trim() } },
      { onSuccess: close },
    );
  return (
    <form
      className="prompt-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        autoFocus
        rows={4}
        aria-label={`Comment at ${address}`}
        value={text}
        maxLength={10000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          }
        }}
      />
      <code className="muted">{address}</code>
      <div className="modal-actions">
        <span className="muted">Shift Enter adds a line</span>
        <BusyButton className="primary" type="submit" busy={annotate.isPending}>
          <Check size={15} /> {text.trim() || !stored ? "Save" : "Remove"}
        </BusyButton>
      </div>
    </form>
  );
}
