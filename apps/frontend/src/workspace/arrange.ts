import type {
  IJsonModel,
  IJsonRowNode,
  IJsonTabSetNode,
} from "flexlayout-react";
import type { Arrangement } from "../lib/store";

const names: Record<string, string> = {
  explorer: "Explorer",
  overview: "Overview",
  decompiler: "Decompiler",
  assembly: "Assembly",
  pcode: "P-code",
  cfg: "CFG",
  hex: "HEX",
  calls: "Calls",
  data: "Data flow",
  space: "3D",
  inspector: "Inspector",
};
const tab = (id: string) => ({
  type: "tab" as const,
  id,
  name: names[id],
  component: id,
});
const tabs = (weight: number, ids: string[], selected = 0) => ({
  type: "tabset" as const,
  weight,
  selected,
  children: ids.map(tab),
});
const column = (weight: number, children: IJsonTabSetNode[]) => ({
  type: "row" as const,
  weight,
  children,
});

export function arrangement(kind: Arrangement): IJsonModel {
  const children: (IJsonRowNode | IJsonTabSetNode)[] = {
    read: () => [
      tabs(20, ["explorer"]),
      tabs(53, [
        "overview",
        "decompiler",
        "assembly",
        "pcode",
        "cfg",
        "hex",
        "calls",
        "data",
        "space",
      ]),
      tabs(27, ["inspector"]),
    ],
    split: () => [
      column(20, [tabs(56, ["explorer"]), tabs(44, ["inspector"])]),
      tabs(
        42,
        ["overview", "decompiler", "pcode", "cfg", "calls", "data", "space"],
        1,
      ),
      tabs(38, ["assembly", "hex"]),
    ],
    graph: () => [
      column(20, [tabs(56, ["explorer"]), tabs(44, ["inspector"])]),
      tabs(37, ["overview", "decompiler", "assembly", "pcode", "hex"], 1),
      tabs(43, ["cfg", "calls", "data", "space"]),
    ],
    bytes: () => [
      column(20, [tabs(56, ["explorer"]), tabs(44, ["inspector"])]),
      tabs(
        34,
        ["overview", "decompiler", "assembly", "pcode", "cfg", "calls", "data"],
        2,
      ),
      tabs(46, ["hex", "space"]),
    ],
  }[kind]();
  return {
    global: {
      tabEnableClose: false,
      tabSetEnableMaximize: true,
      tabSetMinWidth: 210,
      splitterSize: 8,
      tabSetEnableDeleteWhenEmpty: false,
    },
    borders: [],
    layout: { type: "row", children },
  };
}

// Preserve resized columns and custom docks. Only convert the original
// standalone log row to the collapsible activity tray.
function withoutLogRow(input: IJsonModel): IJsonModel {
  const [left, stack] = input.layout.children;
  if (
    input.layout.children.length !== 2 ||
    left?.type !== "tabset" ||
    stack?.type !== "row" ||
    stack.children.length !== 2
  )
    return input;
  const [body, logs] = (stack as IJsonRowNode).children as [
    IJsonRowNode,
    IJsonTabSetNode,
  ];
  if (
    body.type !== "row" ||
    logs.type !== "tabset" ||
    logs.children.length !== 1 ||
    logs.children[0].component !== "jobs"
  )
    return input;
  const total = body.children.reduce((sum, n) => sum + (n.weight ?? 100), 0);
  if (!total) return input;
  return {
    ...input,
    global: { ...input.global, splitterSize: 8 },
    layout: {
      ...input.layout,
      children: [
        left,
        ...body.children.map((n) => ({
          ...n,
          weight: ((n.weight ?? 100) * (stack.weight ?? 100)) / total,
        })),
      ],
    },
  };
}

// A layout saved before a view existed keeps its shape. The new view joins the
// tab group of its closest relative.
export function savedLayout(input: IJsonModel): IJsonModel {
  const layout = structuredClone(withoutLogRow(input));
  const groups: IJsonTabSetNode[] = [];
  const visit = (node: IJsonRowNode | IJsonTabSetNode) => {
    if (node.type === "tabset") groups.push(node as IJsonTabSetNode);
    else (node as IJsonRowNode).children.forEach(visit);
  };
  visit(layout.layout);
  const find = (id: string) =>
    groups.find((g) => g.children.some((t) => (t.id ?? t.component) === id));
  if (!find("space")) {
    const near = ["data", "calls", "cfg", "decompiler"]
      .map(find)
      .find((group) => group);
    near?.children.push(tab("space"));
  }
  return layout;
}
