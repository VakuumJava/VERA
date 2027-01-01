import { useState } from "react";
import { Check, Copy, FolderPlus, Play } from "lucide-react";
import { about } from "../lib/about";
import { useAppearance } from "../lib/appearance";
import { copyText } from "../lib/clipboard";
import { useWorkspace } from "../lib/store";
import { BusyButton, ErrorState, Modal, Owl } from "../ui/Common";
import { flight } from "./flight";
import { useCreateProject } from "./useImport";
import { moreViews } from "./views";

export type DialogName = "project" | "tools" | "display" | "about";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewProjectDialog({ open, onOpenChange }: DialogProps) {
  const [name, setName] = useState("");
  const create = useCreateProject();
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    create.mutate(name, {
      onSuccess: ({ id }) => {
        useWorkspace.getState().set({
          projectId: id,
          binaryId: null,
          functionAddress: null,
          address: null,
          view: "workspace",
        });
        onOpenChange(false);
        setName("");
      },
    });
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Create a project"
      description="A local workspace for your binaries, annotations and analysis artifacts."
    >
      <form onSubmit={submit}>
        <label className="field-label">
          Project name
          <input
            autoFocus
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Algorithm research"
          />
        </label>
        {create.isError && <ErrorState error={create.error} />}
        <div className="modal-actions">
          <button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <BusyButton
            className="primary"
            type="submit"
            disabled={!name.trim()}
            busy={create.isPending}
          >
            Create project
          </BusyButton>
        </div>
      </form>
    </Modal>
  );
}

export function MoreToolsDialog({
  open,
  onOpenChange,
  onNewProject,
}: DialogProps & { onNewProject: () => void }) {
  const view = useWorkspace((s) => s.view);
  const set = useWorkspace((s) => s.set);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="More tools"
      description="Open a workspace on this device."
    >
      <div className="tools-menu">
        {moreViews.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-current={id === view ? "page" : undefined}
            onClick={() => {
              onOpenChange(false);
              set({ view: id });
            }}
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
        <button onClick={onNewProject}>
          <FolderPlus size={20} />
          New project
        </button>
      </div>
    </Modal>
  );
}

export function DisplayDialog({ open, onOpenChange }: DialogProps) {
  const { codeSize, motion, flight: introOn, set } = useAppearance();
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Display"
      description="Adjust code and motion on this device."
    >
      <div className="display-options">
        <label>
          Code size{" "}
          <input
            type="range"
            aria-label="Code size"
            min="12"
            max="20"
            step="1"
            value={codeSize}
            onChange={(event) => set({ codeSize: Number(event.target.value) })}
          />
          <code>{codeSize}px</code>
        </label>
        <code className="display-preview">int total = count + 1;</code>
        <label>
          <input
            type="checkbox"
            checked={introOn}
            onChange={(event) => set({ flight: event.target.checked })}
          />
          Owl flight on startup
        </label>
        <label>
          <input
            type="checkbox"
            checked={motion}
            onChange={(event) => set({ motion: event.target.checked })}
          />
          Interface animations
        </label>
        <p className="muted">System reduced motion settings take priority.</p>
        <div className="modal-actions">
          <button
            onClick={() => {
              onOpenChange(false);
              flight(true);
            }}
          >
            <Play size={14} />
            Replay intro
          </button>
          <button className="primary" onClick={() => onOpenChange(false)}>
            <Check size={15} />
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function AboutDialog({ open, onOpenChange }: DialogProps) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="About VERA"
      description="A local workspace for reverse engineering."
    >
      <div className="about-vera">
        <Owl size={96} />
        <dl>
          <dt>Version</dt>
          <dd>{about.version}</dd>
          <dt>Made by</dt>
          <dd>{about.author}</dd>
          <dt>Support</dt>
          <dd>
            {about.support}
            <button
              className="icon-button"
              aria-label="Copy the support contact"
              onClick={() => void copyText(about.support, "Support contact")}
            >
              <Copy size={13} />
            </button>
          </dd>
          <dt>License</dt>
          <dd>{about.license}</dd>
        </dl>
      </div>
    </Modal>
  );
}
