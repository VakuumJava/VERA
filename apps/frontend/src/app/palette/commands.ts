import {
  Braces,
  Cpu,
  FileCode2,
  FileText,
  FlaskConical,
  FolderPlus,
  Keyboard,
  SquareTerminal,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { exportNotes } from "../../lib/exports";
import { useWorkspace } from "../../lib/store";
import type { BinaryInfo } from "../../lib/types";

/** One row of the palette. */
export interface Action {
  label: string;
  kind: string;
  address?: string | null;
  icon: LucideIcon;
  run: () => void;
  /** The palette stays open, because the action only searches further. */
  keepOpen?: boolean;
}

export interface FileActions {
  onImport: () => void;
  onCreate: () => void;
}

export function commands(
  { onImport, onCreate }: FileActions,
  binary?: BinaryInfo,
): Action[] {
  const { set } = useWorkspace.getState();
  const command = (
    label: string,
    icon: LucideIcon,
    run: () => void,
  ): Action => ({ label, icon, run, kind: "Command" });
  return [
    command("Import a binary", Upload, onImport),
    command("Create a project", FolderPlus, onCreate),
    command("Open assembly pad", FileCode2, () => set({ view: "pad" })),
    command("Open Solver editor", SquareTerminal, () =>
      set({ view: "solver", solverRequest: { kind: "editor" } }),
    ),
    command("REIT · Invert selected operations", Braces, () =>
      set({ view: "solver", solverRequest: { kind: "reit" } }),
    ),
    command("Open Crypto Lab", FlaskConical, () => set({ view: "crypto" })),
    command("Manage engines", Cpu, () => set({ view: "engines" })),
    ...(binary
      ? [
          command(
            "Export notes as a Markdown report",
            FileText,
            () => void exportNotes(binary, "markdown"),
          ),
          command(
            "Export names, notes and types as an IDA script",
            SquareTerminal,
            () => void exportNotes(binary, "ida"),
          ),
        ]
      : []),
    command("Keyboard shortcuts", Keyboard, () =>
      set({ prompt: { kind: "shortcuts" } }),
    ),
  ];
}
