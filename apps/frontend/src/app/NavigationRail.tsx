import { useLayoutEffect, useRef } from "react";
import { Ellipsis, FolderPlus, Settings2 } from "lucide-react";
import { slideMark } from "../lib/motion";
import { useWorkspace, type View } from "../lib/store";
import type { DialogName } from "./dialogs";
import { mainViews, moreViews } from "./views";

export function NavigationRail({
  shown,
  dialog,
  openDialog,
}: {
  shown: View;
  dialog: DialogName | null;
  openDialog: (name: DialogName) => void;
}) {
  const hasBinary = useWorkspace((s) => !!s.binaryId);
  const set = useWorkspace((s) => s.set);
  const rail = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const active = rail.current?.querySelector(
      ".activity-primary > button.active:not(:last-child)",
    );
    slideMark(rail.current, active, "::before");
  }, [shown]);

  const viewButton = (
    { id, label, short, icon: Icon }: (typeof mainViews)[number],
    secondary?: boolean,
  ) => {
    const needsFile = id === "workspace" && !hasBinary;
    return (
      <button
        key={id}
        data-secondary={secondary}
        className={shown === id ? "active" : ""}
        aria-label={label}
        aria-current={shown === id ? "page" : undefined}
        title={needsFile ? "Select a file from Projects to open code" : label}
        onClick={() => set({ view: needsFile ? "projects" : id })}
      >
        <Icon size={20} />
        <span>{short}</span>
      </button>
    );
  };
  return (
    <nav ref={rail} className="activity-bar" aria-label="Main navigation">
      <div className="activity-primary">
        {mainViews.map((view) => viewButton(view))}
        {moreViews.map((view) => viewButton(view, true))}
        <button
          className={`more-tools ${moreViews.some((v) => v.id === shown) ? "active" : ""}`}
          aria-label="More tools"
          title="More tools"
          aria-haspopup="dialog"
          aria-expanded={dialog === "tools"}
          onClick={() => openDialog("tools")}
        >
          <Ellipsis size={20} />
          <span>More</span>
        </button>
      </div>
      <div className="rail-end">
        <button
          className="activity-create"
          aria-label="New project"
          title="New project"
          onClick={() => openDialog("project")}
        >
          <FolderPlus size={20} />
          <span>New</span>
        </button>
        <button
          title="Display settings"
          aria-label="Display settings"
          onClick={() => openDialog("display")}
        >
          <Settings2 size={20} />
          <span>Display</span>
        </button>
      </div>
    </nav>
  );
}
