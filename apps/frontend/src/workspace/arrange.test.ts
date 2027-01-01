import { describe, expect, it } from "vitest";
import type {
  IJsonModel,
  IJsonRowNode,
  IJsonTabSetNode,
} from "flexlayout-react";
import { arrangement, savedLayout } from "./arrange";

const groups = (model: IJsonModel) => {
  const found: string[][] = [];
  const visit = (node: IJsonRowNode | IJsonTabSetNode) => {
    if (node.type === "tabset")
      found.push((node as IJsonTabSetNode).children.map((t) => t.id ?? ""));
    else (node as IJsonRowNode).children.forEach(visit);
  };
  visit(model.layout);
  return found;
};
const every = [
  "assembly",
  "calls",
  "cfg",
  "data",
  "decompiler",
  "explorer",
  "hex",
  "inspector",
  "overview",
  "pcode",
  "space",
];

describe("arrangement", () => {
  it.each(["read", "split", "graph", "bytes"] as const)(
    "%s keeps every view exactly once",
    (kind) => {
      expect(groups(arrangement(kind)).flat().sort()).toEqual(every);
    },
  );
  it("puts C and assembly in different groups for reading side by side", () => {
    const split = groups(arrangement("split"));
    expect(split.find((g) => g.includes("decompiler"))).not.toContain(
      "assembly",
    );
  });
});

describe("savedLayout", () => {
  const old = (): IJsonModel => {
    const model = structuredClone(arrangement("read"));
    const main = model.layout.children[1] as IJsonTabSetNode;
    main.children = main.children.filter((t) => t.id !== "space");
    main.weight = 61;
    return model;
  };
  it("adds a view that did not exist when the layout was saved", () => {
    const input = old();
    const output = savedLayout(input);
    expect(groups(output).flat().sort()).toEqual(every);
    expect(output.layout.children[1].weight).toBe(61);
    expect(groups(input).flat()).not.toContain("space");
  });
  it("leaves a complete layout alone", () => {
    const input = arrangement("graph");
    expect(savedLayout(input)).toEqual(input);
  });
});
