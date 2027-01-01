import { useEffect, useLayoutEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppearance } from "../lib/appearance";
import { finishPendingFunction, indexing } from "../lib/navigation";
import { useBinary, useProject } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { CommandPalette } from "./palette/CommandPalette";
import {
  AboutDialog,
  DisplayDialog,
  MoreToolsDialog,
  NewProjectDialog,
  type DialogName,
} from "./dialogs";
import { DropZone } from "./DropZone";
import { finishFlight } from "./flight";
import { Jobs } from "./Jobs";
import { MainView } from "./MainView";
import { NavigationRail } from "./NavigationRail";
import { StatusBar } from "./StatusBar";
import { Titlebar } from "./Titlebar";
import { useForgetMissing } from "./useForgetMissing";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useImport } from "./useImport";
import { useNativeMenu } from "./useNativeMenu";
import { useServerEvents } from "./useServerEvents";

function useDisplaySettings() {
  const { codeSize, motion } = useAppearance();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--code-size", `${codeSize}px`);
    root.dataset.motion = motion ? "on" : "off";
  }, [codeSize, motion]);
}

export default function App() {
  const set = useWorkspace((s) => s.set);
  const pendingFunction = useWorkspace((s) => s.pendingFunction);
  // Without a file the workspace has nothing to show, so the pad opens instead.
  const shown = useWorkspace((s) =>
    s.view === "workspace" && !s.binaryId ? "pad" : s.view,
  );
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const binary = useBinary(true).data;
  const project = useProject().data;
  const files = useImport();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<{ status: string }>("/health"),
    refetchInterval: 10_000,
    retry: 1,
  });
  const working = indexing(binary) || files.importing;
  const newProject = () => setDialog("project");
  const dialogProps = (name: DialogName) => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });

  useDisplaySettings();
  useServerEvents();
  useForgetMissing();
  useGlobalShortcuts({
    logsOpen,
    showLogs: setLogsOpen,
    openPicker: files.openPicker,
    prepared: !!binary?.preparation,
  });
  useNativeMenu({
    import: files.openPicker,
    project: newProject,
    search: () => set({ palette: true }),
  });
  useLayoutEffect(finishFlight, []);
  useEffect(() => finishPendingFunction(binary), [binary, pendingFunction]);

  return (
    <div className="app-shell">
      <Titlebar working={working} files={files} />
      <div className="app-body">
        <NavigationRail shown={shown} dialog={dialog} openDialog={setDialog} />
        <div className="main-area">
          {health.isError && (
            <div className="offline-bar" role="alert">
              Analysis service is offline.{" "}
              <button onClick={() => health.refetch()}>Retry connection</button>
            </div>
          )}
          <MainView
            shown={shown}
            onImport={files.openPicker}
            onNewProject={newProject}
            onLogs={() => setLogsOpen(true)}
          />
          {logsOpen && <LogDrawer onClose={() => setLogsOpen(false)} />}
        </div>
      </div>
      <StatusBar
        connection={health.status}
        working={working}
        logsOpen={logsOpen}
        onLogs={() => setLogsOpen(!logsOpen)}
        onAbout={() => setDialog("about")}
      />
      <MoreToolsDialog {...dialogProps("tools")} onNewProject={newProject} />
      <DisplayDialog {...dialogProps("display")} />
      <NewProjectDialog {...dialogProps("project")} />
      <AboutDialog {...dialogProps("about")} />
      <DropZone
        busy={files.importing}
        project={project?.name}
        onFiles={(dropped) => void files.importFiles(dropped)}
        onError={(notice) => set({ notice })}
      />
      <CommandPalette onImport={files.openPicker} onCreate={newProject} />
      <Toast />
    </div>
  );
}

function LogDrawer({ onClose }: { onClose: () => void }) {
  return (
    <section className="activity-drawer" aria-label="Analysis logs">
      <header>
        <Activity size={15} />
        Analysis logs
        <button
          title="Close logs"
          className="icon-button"
          aria-label="Close logs"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <Jobs />
    </section>
  );
}

/** A short confirmation leaves early. A sentence stays long enough to read. */
const readingTime = (text: string) =>
  Math.min(9000, Math.max(3000, 1800 + text.length * 55));

function Toast() {
  const notice = useWorkspace((s) => s.notice);
  const set = useWorkspace((s) => s.set);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => set({ notice: null }), readingTime(notice));
    return () => clearTimeout(timer);
  }, [notice, set]);
  if (!notice) return null;
  return (
    <div className="toast" role="status">
      <span>{notice}</span>
      <button
        className="icon-button"
        aria-label="Dismiss notification"
        onClick={() => set({ notice: null })}
      >
        <X size={14} />
      </button>
    </div>
  );
}
