import { useBinary } from "../lib/queries";
import { useWorkspace, type SpaceMode } from "../lib/store";
import { Empty } from "../ui/Common";
import { ByteViews } from "./ByteViews";
import { CallSpaceView } from "./CallSpaceView";

const modes: { id: SpaceMode; label: string }[] = [
  { id: "calls", label: "Calls" },
  { id: "relief", label: "File relief" },
  { id: "cloud", label: "Byte cloud" },
];

export function SpacePane() {
  const mode = useWorkspace((s) => s.space.mode);
  const binary = useBinary().data;
  if (!binary)
    return (
      <Empty title="Open a binary">
        Its calls and bytes can be explored in three dimensions.
      </Empty>
    );
  return (
    <div className="space-pane panel-fill">
      <div className="graph-bar">
        <div className="segmented" role="tablist" aria-label="3D view">
          {modes.map((m) => (
            <button
              key={m.id}
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => useWorkspace.setState({ space: { mode: m.id } })}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="graph-extra">
          Drag to turn · scroll to zoom
          {mode === "calls"
            ? " · double-click opens a function"
            : mode === "relief"
              ? " · double-click goes closer"
              : ""}
        </span>
      </div>
      {mode === "calls" ? <CallSpaceView /> : <ByteViews mode={mode} />}
    </div>
  );
}
