import { Focus } from "lucide-react";
import { useWorkspace } from "../lib/store";
import type { Operation } from "../lib/types";
import { Empty, Status } from "../ui/Common";
import { SliceResults } from "./SliceResults";

/** The operations that a value comes from or flows into. */
export function SlicePane({ onSelect }: { onSelect: (op: Operation) => void }) {
  const slice = useWorkspace((s) => s.slice);
  const selected = useWorkspace((s) => s.selectedOp);
  return (
    <div className="scroll-pane focus-pane">
      {slice ? (
        <>
          <div className="slice-banner">
            <Focus size={16} />
            <strong>
              {slice.included} / {slice.total}{" "}
              {slice.functions ? "IR nodes" : "operations"}
            </strong>
            <Status value={slice.verification} />
          </div>
          <SliceResults slice={slice} onSelect={onSelect} selected={selected} />
          <div className="analysis-note">
            <div>
              <strong>Scope & assumptions</strong>
              {slice.assumptions.map((assumption) => (
                <p key={assumption}>{assumption}</p>
              ))}
            </div>
          </div>
        </>
      ) : (
        <Empty title="Choose a slice target">
          Select an operation in P-code or the inspector, then run a backward or
          forward slice.
        </Empty>
      )}
    </div>
  );
}
