import {
  FileText,
  GitCompareArrows,
  Save,
  SquareTerminal,
  Undo2,
} from "lucide-react";
import { revert, type PatchRun } from "../../edits/patches";
import { analyzePatched, exportNotes, savePatched } from "../../lib/exports";
import { notifyError } from "../../lib/notice";
import type { BinaryInfo } from "../../lib/types";

/** Takes notes out of VERA. */
export const NoteActions = ({ binary }: { binary: BinaryInfo }) => (
  <div className="explorer-actions">
    <button
      title="Names, notes, types and patches as a Markdown file"
      onClick={() => void exportNotes(binary, "markdown")}
    >
      <FileText size={14} /> Report
    </button>
    <button
      title="A Python script that repeats this work in IDA"
      onClick={() => void exportNotes(binary, "ida")}
    >
      <SquareTerminal size={14} /> IDA script
    </button>
  </div>
);

export const PatchActions = ({
  binary,
  patches,
}: {
  binary: BinaryInfo;
  patches: PatchRun[];
}) => (
  <div className="explorer-actions">
    <button
      title="Save the file with these changes under another name"
      onClick={() => void savePatched(binary)}
    >
      <Save size={14} /> Save copy
    </button>
    <button
      title="Analyze the patched copy and compare both files"
      onClick={() => void analyzePatched(binary)}
    >
      <GitCompareArrows size={14} /> Compare
    </button>
    <button
      className="icon-button"
      aria-label="Restore all original bytes"
      title="Restore all original bytes"
      onClick={() => void revert(patches).catch(notifyError)}
    >
      <Undo2 size={14} />
    </button>
  </div>
);
