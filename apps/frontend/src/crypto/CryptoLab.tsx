import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Check, FlaskConical, Save } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { Pipeline } from "../lib/types";
import { BusyButton, Empty, ErrorState } from "../ui/Common";
import { DraftStatus } from "./DraftStatus";
import { InversePanel } from "./InversePanel";
import { projectDraft } from "./pipelineDraft";
import { PipelineSource } from "./PipelineSource";
import { pipelineProblem } from "./pipelineValidation";
import { StepEditor } from "./StepEditor";
import { tableText } from "./steps";
import { useVerification } from "./useVerification";

/** Builds a reversible byte transformation and proves its inverse. */
export function CryptoLab() {
  const projectId = useWorkspace((s) => s.projectId);
  if (!projectId)
    return (
      <Empty title="Choose a project first">
        Crypto Lab saves the draft and its binary references inside the selected
        project.
      </Empty>
    );
  return <ProjectCryptoLab key={projectId} projectId={projectId} />;
}

function ProjectCryptoLab({ projectId }: { projectId: string }) {
  const draft = useMemo(() => projectDraft(projectId), [projectId]);
  const snapshot = useSyncExternalStore(draft.subscribe, draft.getSnapshot);
  const { pipeline, status } = snapshot;
  const ready = snapshot.ready && status !== "loading";
  const { verify, cancel, running, cancelled, result, error } =
    useVerification(pipeline);
  const problem = pipelineProblem(pipeline);
  const update = (change: Partial<Pipeline>) =>
    draft.update({ ...draft.getSnapshot().pipeline, ...change });
  useEffect(() => draft.start(), [draft]);

  // Bytes from HEX and pipelines recovered in Analysis Lab wait in the store
  // until the project's own draft is loaded.
  const bytes = useWorkspace((s) => s.cryptoInput);
  const recovered = useWorkspace((s) => s.cryptoPipeline);
  useEffect(() => {
    if (!ready || (!recovered && !bytes)) return;
    if (recovered) update({ ...recovered, table_text: tableText(recovered) });
    if (bytes) update({ data: bytes });
    useWorkspace.setState({ cryptoPipeline: null, cryptoInput: "" });
  }, [ready, recovered, bytes]);

  return (
    <div className="crypto-lab scroll-pane">
      <div className="page-heading">
        <div>
          <span className="eyebrow">ALGORITHM WORKBENCH</span>
          <h1>
            <FlaskConical size={23} /> Crypto Lab
          </h1>
          <p>Build a byte transformation. Derive and verify its inverse.</p>
        </div>
        <BusyButton
          busy={status === "saving"}
          disabled={!ready || status === "saved" || status === "conflict"}
          onClick={() => void draft.save()}
        >
          <Save size={14} /> Save now
        </BusyButton>
      </div>
      <DraftStatus draft={draft} snapshot={snapshot} />
      <PipelineSource projectId={projectId} pipeline={pipeline} />
      <div className="crypto-columns">
        <fieldset className="pipeline-editor" disabled={!ready}>
          <div className="section-heading">
            <h2>Forward pipeline</h2>
            <span>8-bit · modulo 256</span>
          </div>
          <StepEditor pipeline={pipeline} update={update} />
          <div className="data-input">
            <label className="field-label">
              Input bytes · hexadecimal
              <textarea
                rows={5}
                maxLength={131072}
                className="mono"
                value={pipeline.data}
                onChange={(e) => update({ data: e.target.value })}
                placeholder="Enter hex bytes, e.g. 00 7f 80 ff"
              />
            </label>
            <div className="input-help">
              <span>
                {Math.floor(pipeline.data.replace(/\s/g, "").length / 2)} bytes
              </span>
              <span>Or send bytes from HEX view</span>
            </div>
          </div>
          <BusyButton
            className="primary verify-button"
            busy={running}
            disabled={!snapshot.ready || !!problem}
            onClick={() => void verify()}
          >
            <Check size={15} /> Verify & derive inverse
          </BusyButton>
          {running && <button onClick={cancel}>Cancel verification</button>}
          {problem && (
            <p className="scope-note" role="status">
              {problem}
            </p>
          )}
          {cancelled && <p role="status">Verification cancelled.</p>}
          {!!error && <ErrorState error={error} />}
        </fieldset>
        <InversePanel
          pipeline={pipeline}
          result={result}
          setLanguage={(language) => update({ language })}
        />
      </div>
    </div>
  );
}
