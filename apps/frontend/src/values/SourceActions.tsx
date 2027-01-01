import { Copy, Download, SquareTerminal } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { download } from "../lib/api";
import { expressionFile, toSolver } from "../lib/solver";

/** Copy, save or run the generated C. */
export function SourceActions({
  source,
  filename,
  values,
}: {
  source: string;
  filename: string;
  values?: string[];
}) {
  const name = filename.endsWith(".py") ? "Python solver" : "C code";
  return (
    <div className="source-actions">
      <button
        className="icon-button send-solver"
        aria-label={"Open " + name + " in Solver"}
        title={"Edit and run " + name + " in Solver"}
        type="button"
        onClick={() => toSolver(expressionFile(source, filename, values))}
      >
        <SquareTerminal size={15} />
      </button>
      <button
        className="icon-button"
        aria-label={"Copy " + name}
        title={"Copy " + name}
        type="button"
        onClick={() => void copyText(source, name)}
      >
        <Copy size={14} />
      </button>
      <button
        aria-label={"Save " + name}
        title={"Save " + filename}
        type="button"
        className="icon-button"
        onClick={() => download(filename, source)}
      >
        <Download size={15} />
      </button>
    </div>
  );
}
