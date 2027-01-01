import {
  Bug,
  Code2,
  Cpu,
  FileCode2,
  FlaskConical,
  FolderOpen,
  GitCompareArrows,
  MessagesSquare,
  Microscope,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import type { View } from "../lib/store";

interface ViewButton {
  id: View;
  label: string;
  /** The name under the icon, where space is tight. */
  short: string;
  icon: LucideIcon;
}

/** Shown in the rail on every screen. */
export const mainViews: ViewButton[] = [
  { id: "workspace", label: "Static workspace", short: "Code", icon: Code2 },
  { id: "pad", label: "Open assembly pad", short: "Pad", icon: FileCode2 },
  {
    id: "solver",
    label: "Solver and REIT",
    short: "Solver",
    icon: SquareTerminal,
  },
  { id: "projects", label: "Projects", short: "Projects", icon: FolderOpen },
  { id: "crypto", label: "Crypto Lab", short: "Crypto", icon: FlaskConical },
];

/** Move into the "More" menu on small screens. */
export const moreViews: ViewButton[] = [
  {
    id: "compare",
    label: "Compare binaries",
    short: "Compare",
    icon: GitCompareArrows,
  },
  {
    id: "analysis",
    label: "Analysis Lab",
    short: "Analysis",
    icon: Microscope,
  },
  { id: "debugger", label: "Debugger", short: "Debug", icon: Bug },
  {
    id: "assistant",
    label: "Assistant",
    short: "Assistant",
    icon: MessagesSquare,
  },
  { id: "engines", label: "Engines", short: "Engines", icon: Cpu },
];

/** These show the selected binary and wait until its analysis has finished. */
export const binaryViews: View[] = [
  "workspace",
  "analysis",
  "debugger",
  "assistant",
];
