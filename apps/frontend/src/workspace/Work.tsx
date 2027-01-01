import { FileText, GitCompareArrows, Save, SquareTerminal } from "lucide-react";
import { useAnnotations } from "../edits/annotations";
import { analyzePatched, exportNotes, savePatched } from "../lib/exports";
import { openFunction } from "../lib/navigation";
import { usePatches } from "../edits/patches";
import { useFunctions } from "../lib/queries";
import { useNames } from "../code/reader";
import type { BinaryInfo } from "../lib/types";
import { useTypes } from "../edits/userTypes";
import { useRecent } from "./recent";

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

// The reader's own work on this file: where they were, what they wrote and how
// to take it out. Nothing is shown before there is something to show.
export function Work({ binary }: { binary: BinaryInfo }) {
  const functions = useFunctions().data;
  const notes = useAnnotations().data?.length ?? 0;
  const patches = usePatches().data ?? [];
  const types = useTypes().data;
  const names = useNames((s) => s.names);
  const visited = useRecent((s) => s.files[binary.id]);
  const recent = (visited ?? [])
    .map((address) => functions?.find((f) => f.address === address))
    .filter((f) => !!f)
    .slice(0, 8);
  const variables = Object.keys(names).filter((key) =>
    key.startsWith(`["${binary.id}"`),
  ).length;
  const typed =
    Object.keys(types?.functions ?? {}).length +
    Object.values(types?.variables ?? {}).reduce(
      (sum, rows) => sum + Object.keys(rows).length,
      0,
    ) +
    (types?.declarations.trim() ? 1 : 0);
  const changed = patches.reduce((sum, run) => sum + run.length, 0);
  const written = notes + variables + typed + changed > 0;
  if (!recent.length && !written) return null;
  const parts = [
    notes && plural(notes, "note", "notes"),
    variables && plural(variables, "variable name", "variable names"),
    typed && plural(typed, "type", "types"),
    changed && plural(changed, "changed byte", "changed bytes"),
  ].filter(Boolean);
  return (
    <section className="work" aria-label="Your work">
      {recent.length > 0 && (
        <div className="work-recent">
          <h2>Recent</h2>
          <div>
            {recent.map((fn) => (
              <button
                key={fn.address}
                className="chip"
                data-peek={fn.address}
                data-function={fn.address}
                onClick={() => openFunction(binary, fn.address, fn.name)}
              >
                {fn.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {written && (
        <div className="work-saved">
          <h2>Your work</h2>
          <span>{parts.join(" · ")}</span>
          <div>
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
            {changed > 0 && (
              <>
                <button onClick={() => void savePatched(binary)}>
                  <Save size={14} /> Save patched copy
                </button>
                <button
                  title="Add the patched copy to this project and compare both files"
                  onClick={() => void analyzePatched(binary)}
                >
                  <GitCompareArrows size={14} /> Analyze and compare
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
