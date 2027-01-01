import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { api } from "../lib/api";
import { indexing } from "../lib/navigation";
import { useBinary } from "../lib/queries";
import { useWorkspace, type View } from "../lib/store";
import type { Project } from "../lib/types";
import { AssemblyPad } from "../pad/AssemblyPad";
import { Projects } from "../projects/Projects";
import { ErrorState, Loading } from "../ui/Common";
import { IndexingStatus } from "./Jobs";
import { binaryViews } from "./views";

const Workspace = lazy(() =>
  import("../workspace/Workspace").then((m) => ({ default: m.Workspace })),
);
const AnalysisLab = lazy(() =>
  import("../analysis/AnalysisLab").then((m) => ({ default: m.AnalysisLab })),
);
const Assistant = lazy(() =>
  import("../assistant/Assistant").then((m) => ({ default: m.Assistant })),
);
const Debugger = lazy(() =>
  import("../debugger/Debugger").then((m) => ({ default: m.Debugger })),
);
const Engines = lazy(() =>
  import("../engines/Engines").then((m) => ({ default: m.Engines })),
);
const Compare = lazy(() =>
  import("../compare/Compare").then((m) => ({ default: m.Compare })),
);
const CryptoLab = lazy(() =>
  import("../crypto/CryptoLab").then((m) => ({ default: m.CryptoLab })),
);
const Solver = lazy(() => import("../solver/Solver"));

interface MainViewProps {
  shown: View;
  onImport: () => void;
  onNewProject: () => void;
  onLogs: () => void;
}

export function MainView({
  shown,
  onImport,
  onNewProject,
  onLogs,
}: MainViewProps) {
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  return (
    <main className="workbench" aria-label="VERA workbench">
      <Suspense fallback={<Loading>Loading workspace…</Loading>}>
        <CurrentView
          shown={shown}
          onImport={onImport}
          onNewProject={onNewProject}
          onLogs={onLogs}
        />
      </Suspense>
      <Kept className="pad-host" shown={shown === "pad"}>
        <AssemblyPad
          projects={projects.data ?? []}
          onImport={onImport}
          onCreate={onNewProject}
        />
      </Kept>
      <Kept className="crypto-host" shown={shown === "crypto"}>
        <CryptoLab />
      </Kept>
      <Kept className="solver-host" shown={shown === "solver"}>
        <Solver active={shown === "solver"} />
      </Kept>
    </main>
  );
}

/** Stays mounted after the first visit, so a draft survives a look elsewhere. */
function Kept({
  className,
  shown,
  children,
}: {
  className: string;
  shown: boolean;
  children: ReactNode;
}) {
  const [visited, setVisited] = useState(shown);
  useEffect(() => {
    if (shown) setVisited(true);
  }, [shown]);
  if (!visited && !shown) return null;
  return (
    <div className={className} hidden={!shown}>
      <Suspense fallback={<div className="loading">Opening…</div>}>
        {children}
      </Suspense>
    </div>
  );
}

function CurrentView({ shown, onImport, onNewProject, onLogs }: MainViewProps) {
  const { binaryId, functionAddress } = useWorkspace(
    useShallow((s) => ({
      binaryId: s.binaryId,
      functionAddress: s.functionAddress,
    })),
  );
  const binary = useBinary();
  if (binaryId && binaryViews.includes(shown)) {
    if (binary.isError && !binary.data)
      return <ErrorState error={binary.error} retry={() => binary.refetch()} />;
    if (!binary.data || indexing(binary.data))
      return (
        <IndexingStatus
          key={binaryId}
          id={binaryId}
          binary={binary.data}
          onLogs={onLogs}
        />
      );
  }
  switch (shown) {
    case "projects":
      return <Projects onCreate={onNewProject} onImport={onImport} />;
    case "workspace":
      return <Workspace key={binaryId} />;
    case "analysis":
      return <AnalysisLab key={`${binaryId}:${functionAddress}`} />;
    case "debugger":
      return <Debugger />;
    case "assistant":
      return <Assistant key={binaryId} />;
    case "engines":
      return <Engines />;
    case "compare":
      return <Compare onImport={onImport} />;
    default:
      return null;
  }
}
