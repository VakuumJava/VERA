import { describe, expect, it } from "vitest";
import type { FunctionInfo, Section } from "../lib/types";
import {
  callSpace,
  cellRange,
  cellSections,
  evenness,
  zoomRange,
  type ByteMap,
} from "./layout";

const fn = (address: string, over = {}) =>
  ({
    address,
    name: address,
    size: 40,
    external: false,
    source: "t",
    ...over,
  }) as FunctionInfo;
const call = (source: string, target: string) => ({ source, target });

describe("call space", () => {
  const space = callSpace(
    [fn("0x1"), fn("0x2"), fn("0x3"), fn("0x4"), fn("0x5"), fn("0x6")],
    [
      call("0x1", "0x2"),
      call("0x2", "0x3"),
      call("0x3", "0x2"),
      call("0x1", "0x3"),
      call("0x5", "0x6"),
      call("0x6", "0x5"),
      call("0x1", "0xdead"),
    ],
    "0x1",
  );
  const at = (id: string) => space.nodes[space.index.get(id)!];
  it("uses the shortest call depth and keeps every function", () => {
    expect(space.nodes).toHaveLength(6);
    expect(["0x1", "0x2", "0x3"].map((id) => at(id).layer)).toEqual([0, 1, 1]);
    expect(at("0x1")).toMatchObject({ x: 0, z: 0, reached: true });
  });
  it("marks functions without a direct path from the entry", () => {
    expect(at("0x4").reached).toBe(false);
    expect(at("0x5")).toMatchObject({ reached: false, layer: 0 });
    expect(at("0x6").layer).toBe(1);
  });
  it("never places two functions on one spot", () => {
    const wide = callSpace(
      Array.from({ length: 400 }, (_, i) => fn(`0x${(i + 1).toString(16)}`)),
      [],
      "0x1",
    );
    expect(new Set(wide.nodes.map((n) => `${n.x},${n.y},${n.z}`)).size).toBe(
      400,
    );
    expect(wide.nodes.every((n) => Number.isFinite(n.x + n.z))).toBe(true);
  });
  it("accepts an empty graph", () => {
    expect(callSpace([], [], null).nodes).toEqual([]);
  });
});

describe("byte map", () => {
  const map: ByteMap = {
    start: "0x1000",
    end: "0x4ff0",
    total: 0x8000,
    cells: {
      order: 3,
      cell_size: 0x100,
      entropy: Array(64).fill(4),
      classes: Array(64).fill(3),
      class_names: [],
      ceiling: 7,
      sampled: false,
    },
    cloud: {
      axis: 64,
      points: [],
      distinct: 0,
      shown: 0,
      triplets: 0,
      bytes_read: 0,
      sampled: false,
    },
  };
  it("zooms into one sixteenth and stops at the last bytes", () => {
    expect(zoomRange(map, 6)).toEqual({ start: 0x1400, end: 0x1800 });
    expect(zoomRange(map, 63)).toEqual({ start: 0x4c00, end: 0x4ff0 });
    expect(cellRange(map, 63)).toEqual({ start: 0x4f00, end: 0x4ff0 });
    expect(
      zoomRange(
        { ...map, end: "0x1040", cells: { ...map.cells, cell_size: 1 } },
        0,
      ),
    ).toBeNull();
  });
  it("assigns a cell to the section that covers most of it", () => {
    const section = (offset: string, file_size: number) =>
      ({ offset, file_size }) as Section;
    const found = cellSections(map, [
      section("0x1000", 0x150),
      section("0x1150", 0x300),
      section("0x3000", 0),
    ]);
    expect(found.slice(0, 5)).toEqual([0, 1, 1, 1, 1]);
    expect(found[5]).toBe(-1);
  });
  it("compares occupied bins with random bytes", () => {
    const cloud = { ...map.cloud, triplets: 200000, distinct: 140000 };
    expect(evenness(cloud)).toBeGreaterThan(0.95);
    expect(evenness({ ...cloud, distinct: 1400 })).toBeLessThan(0.02);
    expect(evenness(map.cloud)).toBe(0);
  });
});
