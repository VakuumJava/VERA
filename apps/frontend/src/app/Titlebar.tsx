import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronsUpDown,
  Download,
  FileCode2,
  FolderOpen,
  Search,
  Upload,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { flushProjectDraft } from "../crypto/pipelineDraft";
import { UndoButtons } from "../edits/UndoButtons";
import { api, download } from "../lib/api";
import { useProject } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { BusyButton, Owl } from "../ui/Common";
import { notifyError } from "../lib/notice";
import { flight } from "./flight";
import type { useImport } from "./useImport";

async function exportProject(projectId: string) {
  try {
    await flushProjectDraft(projectId);
    const project = await api(`/projects/${projectId}/portable`);
    download(
      "vera-project.json",
      JSON.stringify(project, null, 2),
      "application/json",
    );
  } catch (error) {
    notifyError(error);
  }
}

export function Titlebar({
  working,
  files,
}: {
  working: boolean;
  files: ReturnType<typeof useImport>;
}) {
  const { view, projectId, binaryId, set, selectBinary } = useWorkspace(
    useShallow((s) => ({
      view: s.view,
      projectId: s.projectId,
      binaryId: s.binaryId,
      set: s.set,
      selectBinary: s.selectBinary,
    })),
  );
  const project = useProject().data;
  return (
    <header className="titlebar">
      <div className="identity">
        <button
          className="flight-trigger"
          aria-label="Replay owl flight"
          onClick={() => flight(true)}
        >
          <Owl state={working ? "working" : "idle"} size={39} />
        </button>
        <button
          className="brand"
          aria-label="VERA project library"
          onClick={() => set({ view: "projects" })}
        >
          <img src="/wordmark.svg" alt="VERA" />
        </button>
      </div>
      <div className="titlebar-divider" />
      <div className="navigation-history">
        <HistoryButtons />
        {view === "workspace" && <UndoButtons />}
      </div>
      <div className="file-path">
        <button
          className="project-switch"
          aria-label={
            project?.name
              ? `Switch project, ${project.name}`
              : "Choose a project"
          }
          onClick={() => set({ view: "projects" })}
        >
          <FolderOpen size={14} />
          <span>{project?.name || "Projects"}</span>
          <ChevronDown size={12} />
        </button>
        {!!project?.binaries?.length && (
          <label className="file-picker">
            <FileCode2 size={15} />
            <select
              className="binary-select"
              aria-label="Selected binary"
              value={binaryId || ""}
              onChange={(event) => selectBinary(event.target.value)}
            >
              <option value="" disabled>
                Select binary
              </option>
              {project.binaries.map((binary) => (
                <option value={binary.id} key={binary.id}>
                  {binary.name}
                </option>
              ))}
            </select>
            <ChevronsUpDown size={13} />
          </label>
        )}
      </div>
      <button
        className="global-search"
        aria-label="Search functions, addresses and commands"
        title="Search code, strings, constants and commands"
        onClick={() => set({ palette: true })}
      >
        <Search size={16} />
        <span>Search functions, strings, bytes…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="shell-actions">
        {projectId && (
          <button
            className="icon-button export-button"
            aria-label="Export portable project"
            title="Export portable project, including original binaries"
            onClick={() => void exportProject(projectId)}
          >
            <Download size={15} />
          </button>
        )}
        <BusyButton
          className="primary import-button"
          aria-label="Import binary"
          title="Import binary · Ctrl O"
          busy={files.importing}
          onClick={files.openPicker}
        >
          <Upload size={15} />
          <span>Import binary</span>
        </BusyButton>
        <FileInputs files={files} hasProject={!!projectId} />
      </div>
    </header>
  );
}

function HistoryButtons() {
  const { canGoBack, canGoForward, back, forward } = useWorkspace(
    useShallow((s) => ({
      canGoBack: s.historyIndex > 0,
      canGoForward: s.historyIndex < s.history.length - 1,
      back: s.back,
      forward: s.forward,
    })),
  );
  return (
    <>
      <button
        className="icon-button"
        aria-label="Navigate back"
        disabled={!canGoBack}
        onClick={back}
      >
        <ArrowLeft size={15} />
      </button>
      <button
        className="icon-button"
        aria-label="Navigate forward"
        disabled={!canGoForward}
        onClick={forward}
      >
        <ArrowRight size={15} />
      </button>
    </>
  );
}

function FileInputs({
  files,
  hasProject,
}: {
  files: ReturnType<typeof useImport>;
  hasProject: boolean;
}) {
  const onChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    void files.importFiles(Array.from(event.target.files ?? []));
    // The same file can be chosen again.
    event.target.value = "";
  };
  return (
    <>
      <input
        ref={files.picker}
        className="file-input"
        type="file"
        aria-label="Choose binary file"
        disabled={!hasProject || files.importing}
        onChange={onChange}
      />
      <input
        ref={files.newProjectPicker}
        className="file-input"
        type="file"
        multiple
        aria-label="Choose binaries for a new project"
        disabled={files.importing}
        onChange={onChange}
      />
    </>
  );
}
