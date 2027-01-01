import {
  ArrowLeft,
  ArrowUpRight,
  FolderOpen,
  FolderPlus,
  Keyboard,
  Upload,
} from "lucide-react";
import { OwlScene } from "../ui/OwlScene";
import type { Project } from "../lib/types";
import { flight } from "../app/flight";
import { useWorkspace } from "../lib/store";

/** Ways out of the pad: files, recent projects and shortcuts. */
export function Sidebar({
  projects,
  onImport,
  onCreate,
  find,
}: {
  projects: Project[];
  onImport: () => void;
  onCreate: () => void;
  find?: () => void;
}) {
  const binaryId = useWorkspace((s) => s.binaryId);
  const set = useWorkspace((s) => s.set);
  return (
    <aside className="pad-projects">
      <button
        className="pad-intro"
        aria-label="Play VERA intro"
        onClick={() => flight(true)}
      >
        <OwlScene />
        <span>Workspace</span>
      </button>
      {binaryId && (
        <button className="pad-back" onClick={() => set({ view: "workspace" })}>
          <ArrowLeft size={15} />
          Back to binary
        </button>
      )}
      <button onClick={onImport}>
        <Upload size={15} />
        Open a binary<kbd>Ctrl O</kbd>
      </button>
      <button onClick={onCreate}>
        <FolderPlus size={15} />
        New project
      </button>
      <div className="pad-recent">
        <div className="pad-recent-title">
          <span>Recent projects</span>
          <button
            aria-label="All projects"
            title="All projects"
            onClick={() => set({ view: "projects" })}
          >
            <ArrowUpRight size={14} />
          </button>
        </div>
        {projects.length ? (
          projects.slice(0, 5).map((p) => (
            <button
              key={p.id}
              onClick={() => set({ projectId: p.id, view: "projects" })}
            >
              <FolderOpen size={14} />
              <span>{p.name}</span>
              <small>{p.binary_count}</small>
            </button>
          ))
        ) : (
          <p>Imported files and notes stay on this machine.</p>
        )}
      </div>
      <div className="pad-shortcuts">
        <div>
          <Keyboard size={15} /> Shortcuts
        </div>
        <button onClick={() => set({ palette: true })}>
          Jump to…<kbd>Ctrl K</kbd>
        </button>
        <button onClick={find} disabled={!find}>
          Find in pad<kbd>Ctrl F</kbd>
        </button>
        <button onClick={onImport}>
          Import file<kbd>Ctrl O</kbd>
        </button>
      </div>
    </aside>
  );
}
