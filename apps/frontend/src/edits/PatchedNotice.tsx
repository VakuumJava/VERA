import { Diff, GitCompareArrows } from "lucide-react";
import { analyzePatched } from "../lib/exports";
import { useBinary } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import type { Address } from "../lib/types";
import { usePatchedCode } from "./patches";

// C, values and branches come from the imported file. A patch changes only the
// bytes, so a view that cannot show it says so.
export function PatchedNotice({ address }: { address: Address }) {
  const groups = usePatchedCode(address);
  const binary = useBinary().data;
  const showPane = useWorkspace((s) => s.showPane);
  if (!groups?.length || !binary) return null;
  const count = groups.reduce((sum, g) => sum + g.replaces.length, 0);
  return (
    <div className="patched-notice" role="note">
      <Diff size={14} aria-hidden="true" />
      <span>
        Original code. You changed {count}{" "}
        {count === 1 ? "instruction" : "instructions"} here.
      </span>
      <button className="text-link" onClick={() => showPane("assembly")}>
        Show in assembly
      </button>
      <button
        className="text-link"
        title="Analyze the patched copy, then compare both files"
        onClick={() => void analyzePatched(binary)}
      >
        <GitCompareArrows size={13} /> Analyze the change
      </button>
    </div>
  );
}
