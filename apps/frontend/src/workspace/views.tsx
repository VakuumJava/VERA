import { lazy, Suspense, type ReactNode } from "react";
import { Jobs } from "../app/Jobs";
import { CodePane } from "../code/CodePane";
import { HexPane } from "../hex/HexPane";
import { Explorer } from "./explorer/Explorer";
import { Inspector } from "./inspector/Inspector";
import { Overview } from "./Overview";

const GraphPane = lazy(() =>
  import("../graph/GraphPane").then((m) => ({ default: m.GraphPane })),
);
const SpacePane = lazy(() =>
  import("../space/SpacePane").then((m) => ({ default: m.SpacePane })),
);

/** Every panel of the workspace, by the name used in saved layouts. */
const panels: Record<string, () => ReactNode> = {
  explorer: () => <Explorer />,
  inspector: () => <Inspector />,
  jobs: () => <Jobs />,
  overview: () => <Overview />,
  decompiler: () => <CodePane />,
  assembly: () => <CodePane kind="assembly" />,
  pcode: () => <CodePane kind="pcode" />,
  cfg: () => <GraphPane />,
  hex: () => <HexPane />,
  calls: () => <GraphPane kind="calls" />,
  data: () => <GraphPane kind="data" />,
  space: () => <SpacePane />,
};

/** Views of the open file, in the order of the menu on narrow screens. */
export const views = [
  { key: "overview", label: "Overview" },
  { key: "decompiler", label: "Decompiler" },
  { key: "assembly", label: "Assembly" },
  { key: "pcode", label: "P-code" },
  { key: "cfg", label: "Control flow graph" },
  { key: "hex", label: "HEX" },
  { key: "calls", label: "Call graph" },
  { key: "data", label: "Data flow" },
  { key: "space", label: "3D space" },
];

/** Views that cost something to keep alive while another tab covers them. */
export const heavy = new Set([
  "assembly",
  "pcode",
  "cfg",
  "calls",
  "data",
  "hex",
  "space",
]);

export const PanelContent = ({ name }: { name: string }) => (
  <Suspense fallback={<div className="loading">Loading view…</div>}>
    {(panels[name] ?? panels.overview)()}
  </Suspense>
);
