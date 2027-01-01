import { useWorkspace } from "../lib/store";
import { PanelContent, views } from "./views";

const panes = [
  { key: "code", label: "Workspace" },
  { key: "explorer", label: "Explorer" },
  { key: "inspector", label: "Inspector" },
  { key: "logs", label: "Logs" },
] as const;

/** One panel at a time, for windows too narrow to dock several. */
export function MobilePanels({
  view,
  setView,
}: {
  view: string;
  setView: (view: string) => void;
}) {
  const pane = useWorkspace((s) => s.mobilePane);
  const name = pane === "code" ? view : pane === "logs" ? "jobs" : pane;
  return (
    <div className="mobile-workspace">
      <nav className="mobile-pane-nav" aria-label="Workspace panels">
        {panes.map(({ key, label }) => (
          <button
            key={key}
            aria-current={pane === key ? "page" : undefined}
            onClick={() => useWorkspace.setState({ mobilePane: key })}
          >
            {label}
          </button>
        ))}
      </nav>
      {pane === "code" && (
        <select
          className="mobile-view-select"
          aria-label="Editor view"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          {views.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      )}
      <div className="mobile-content">
        <PanelContent name={name} />
      </div>
    </div>
  );
}
