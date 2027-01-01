import type { projectDraft } from "./pipelineDraft";

type Draft = ReturnType<typeof projectDraft>;

const words = {
  loading: "Loading project draft…",
  saved: "Saved to project",
  dirty: "Changes pending",
  saving: "Saving to project…",
  error: "Save needs attention",
  conflict: "Conflicting draft retained",
};

/** Whether the draft reached the project, and what to do when it did not. */
export function DraftStatus({
  draft,
  snapshot: { status, revision, error, backupError },
}: {
  draft: Draft;
  snapshot: ReturnType<Draft["getSnapshot"]>;
}) {
  return (
    <>
      <div className="draft-status" role="status">
        <span>{words[status]}</span>
        {revision > 0 && <span className="muted">Revision {revision}</span>}
        {error && <span>{error}</span>}
        {status === "error" && (
          <button onClick={() => void draft.load()}>Retry connection</button>
        )}
        {status === "conflict" && (
          <>
            <button onClick={() => void draft.load(true)}>
              Use saved version
            </button>
            <button onClick={() => void draft.keepLocal()}>
              Replace saved version with my draft
            </button>
          </>
        )}
      </div>
      {backupError && <p role="alert">{backupError}</p>}
    </>
  );
}
