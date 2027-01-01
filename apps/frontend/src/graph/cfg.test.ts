import { describe, expect, it } from "vitest";
import type { Address, CFG } from "../lib/types";
import { analyzeFlow, blockAt, callPath, neighbourhood } from "./cfg";

const block = (id: string, start: number, ...text: string[]) => ({
  id,
  address: `0x${start.toString(16)}` as Address,
  end: `0x${(start + text.length - 1).toString(16)}` as Address,
  label: "block_" + id,
  instructions: text.map((t, i) => ({
    address: `0x${(start + i).toString(16)}` as Address,
    bytes: "90",
    mnemonic: t.split(" ")[0].toUpperCase(),
    text: t,
    pcode: [],
  })),
});
const edge = (source: string, target: string) => ({
  source,
  target,
  label: "flow",
});

describe("control flow", () => {
  // entry -> header; header leaves to exit or runs the body, which jumps back.
  const loop: CFG = {
    nodes: [
      block("2", 0x20, "add eax, 1", "jmp loc_10"),
      block("0", 0x0, "push rbp", "xor eax, eax"),
      block("1", 0x10, "cmp eax, 9", "jg loc_30"),
      block("3", 0x30, "ret"),
    ],
    edges: [edge("0", "1"), edge("1", "2"), edge("1", "3"), edge("2", "1")],
  };
  const flow = analyzeFlow(loop, "0x0");
  const byId = new Map(flow.edges.map((e) => [e.id, e]));

  it("derives branch polarity from the next address", () => {
    expect(byId.get("1>2")?.kind).toBe("fallthrough");
    expect(byId.get("1>3")?.kind).toBe("taken");
    expect(byId.get("0>1")?.kind).toBe("next");
  });
  it("marks back edges, loop bodies, entry and exits", () => {
    expect(flow.entry).toBe("0");
    expect(flow.edges.filter((e) => e.back).map((e) => e.id)).toEqual(["2>1"]);
    expect(flow.loops).toBe(1);
    const depth = Object.fromEntries(flow.blocks.map((b) => [b.id, b.depth]));
    expect(depth).toEqual({ "0": 0, "1": 1, "2": 1, "3": 0 });
    expect(flow.blocks.find((b) => b.id === "1")?.header).toBe(true);
    expect(flow.blocks.filter((b) => b.exit).map((b) => b.id)).toEqual(["3"]);
  });
  it("does not label polarity it cannot prove", () => {
    const apart = analyzeFlow(
      {
        nodes: [
          block("0", 0x0, "jz loc_90"),
          block("9", 0x40, "nop"),
          block("1", 0x80, "ret"),
          block("2", 0x90, "ret"),
        ],
        edges: [edge("0", "1"), edge("0", "2")],
      },
      "0x0",
    );
    expect(apart.edges.map((e) => e.kind)).toEqual(["next", "next"]);
    expect(apart.blocks.find((b) => b.id === "9")?.reachable).toBe(false);
  });
  it("labels switches and drops duplicate edges", () => {
    const many = analyzeFlow(
      {
        nodes: [
          block("0", 0, "jmp rax"),
          block("1", 8, "ret"),
          block("2", 16, "ret"),
          block("3", 24, "ret"),
        ],
        edges: [edge("0", "1"), edge("0", "2"), edge("0", "3"), edge("0", "1")],
      },
      "0x0",
    );
    expect(many.edges.map((e) => e.kind)).toEqual(["case", "case", "case"]);
  });
  it("does not claim a body for a loop with two entries", () => {
    const irreducible = analyzeFlow(
      {
        nodes: [
          block("0", 0, "jz loc_10"),
          block("1", 8, "nop"),
          block("2", 16, "jnz loc_8"),
          block("3", 24, "ret"),
        ],
        edges: [
          edge("0", "1"),
          edge("0", "2"),
          edge("1", "2"),
          edge("2", "1"),
          edge("2", "3"),
        ],
      },
      "0x0",
    );
    expect(irreducible.blocks.find((b) => b.id === "0")?.depth).toBe(0);
    expect(irreducible.blocks.find((b) => b.header)?.depth).toBe(1);
  });
  it("finds the block for an address inside it", () => {
    expect(blockAt(flow.blocks, "0x21")?.id).toBe("2");
    expect(blockAt(flow.blocks, "0x400")).toBeUndefined();
  });
  it("handles an empty graph", () => {
    expect(analyzeFlow({ nodes: [], edges: [] }, "0x0")).toEqual({
      entry: null,
      edges: [],
      loops: 0,
      blocks: [],
    });
  });
});

describe("calls", () => {
  const calls = [
    edge("main", "a"),
    edge("a", "b"),
    edge("b", "c"),
    edge("main", "c"),
    edge("start", "main"),
    edge("b", "b"),
  ];
  it("limits distance and direction", () => {
    const near = neighbourhood(calls, "a", 1, "both");
    expect(Object.fromEntries(near.distance)).toEqual({ a: 0, b: 1, main: -1 });
    const down = neighbourhood(calls, "a", 3, "callees");
    expect([...down.distance.keys()]).toEqual(["a", "b", "c"]);
    expect(
      neighbourhood(calls, "a", 3, "callees", (id) => id !== "b").distance.size,
    ).toBe(1);
    expect(neighbourhood(calls, "main", 3, "both", undefined, 2)).toMatchObject(
      {
        truncated: true,
      },
    );
  });
  it("returns the shortest call path or nothing", () => {
    expect(callPath(calls, "start", "c")).toEqual(["start", "main", "c"]);
    expect(callPath(calls, "c", "start")).toBeNull();
    expect(callPath(calls, "a", "a")).toEqual(["a"]);
  });
});
