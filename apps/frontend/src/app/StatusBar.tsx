import { Activity } from "lucide-react";
import { about } from "../lib/about";
import { useBinary } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { Owl } from "../ui/Common";

export function StatusBar({
  connection,
  working,
  logsOpen,
  onLogs,
  onAbout,
}: {
  connection: "success" | "error" | "pending";
  working: boolean;
  logsOpen: boolean;
  onLogs: () => void;
  onAbout: () => void;
}) {
  const metadata = useBinary().data?.metadata;
  const address = useWorkspace((s) => s.address);
  const connected = connection === "success";
  return (
    <footer className="statusbar">
      <div>
        <button
          className="log-trigger"
          onClick={onLogs}
          aria-expanded={logsOpen}
          title="Toggle analysis logs"
        >
          <Activity size={14} />
          <span>Analysis logs</span>
        </button>
        <span className="status-divider" />
        <span className={`connection-dot ${connected ? "connected" : ""}`} />
        {connected
          ? "Connected"
          : connection === "error"
            ? "Offline"
            : "Connecting…"}
        <span className="status-divider" />
        {working ? (
          <>
            <Owl state="working" size={21} /> Analyzing…
          </>
        ) : (
          <span className="status-muted">
            {metadata
              ? `${metadata.format} · ${metadata.architecture}`
              : "Local workspace"}
          </span>
        )}
      </div>
      <div>
        {address && <span className="mono">{address}</span>}
        <span className="status-divider" />
        <button
          className="log-trigger made-by"
          title={`About VERA · Support - ${about.support}`}
          onClick={onAbout}
        >
          Made by {about.author}
        </button>
      </div>
    </footer>
  );
}
