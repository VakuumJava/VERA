import { describe, expect, it } from "vitest";
import { columns, TALL } from "./columns";

const box = (id: string) => ({ id, width: 100 + id.length * 5, height: 52 });
const link = (source: string, target: string) => ({
  id: `${source}>${target}`,
  source,
  target,
});

function busy() {
  const callees = Array.from({ length: 40 }, (_, i) => `callee${i}`),
    callers = Array.from({ length: 20 }, (_, i) => `caller${i}`),
    far = ["far0", "far1"];
  const distance = new Map<string, number>([
    ["focus", 0],
    ...callees.map((id): [string, number] => [id, 1]),
    ...callers.map((id): [string, number] => [id, -1]),
    ...far.map((id): [string, number] => [id, 2]),
  ]);
  const links = [
    ...callees.map((id) => link("focus", id)),
    ...callers.map((id) => link(id, "focus")),
    link("callee0", "far1"),
    link("callee30", "far0"),
    link("callee3", "callee25"),
    link("callee25", "caller2"),
    link("caller1", "callee9"),
  ];
  const boxes = [...distance.keys()].map(box);
  return { boxes, links, distance, layout: columns(boxes, links, distance) };
}

describe("columns", () => {
  it("places every function once, without overlaps and in readable columns", () => {
    const { boxes, layout } = busy();
    const rects = boxes.map((b) => ({ ...b, ...layout.positions.get(b.id)! }));
    expect(layout.positions.size).toBe(boxes.length);
    for (const a of rects) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(layout.width);
      expect(a.y + a.height).toBeLessThanOrEqual(layout.height);
      for (const b of rects)
        if (a !== b)
          expect(
            a.x + a.width <= b.x ||
              b.x + b.width <= a.x ||
              a.y + a.height <= b.y ||
              b.y + b.height <= a.y,
          ).toBe(true);
    }
    expect(layout.height).toBeLessThan((TALL + 1) * 70);
  });

  it("keeps callers left of the focus and callees right of it", () => {
    const { distance, layout } = busy();
    const focus = layout.positions.get("focus")!.x;
    for (const [id, level] of distance)
      if (level)
        expect(Math.sign(layout.positions.get(id)!.x - focus)).toBe(
          Math.sign(level),
        );
  });

  it("draws orthogonal lines that never cross a function", () => {
    const { boxes, links, layout } = busy();
    const rects = boxes.map((b) => ({ ...b, ...layout.positions.get(b.id)! }));
    for (const { id, source, target } of links) {
      const points = layout.routes.get(id)!;
      const from = rects.find((r) => r.id === source)!,
        to = rects.find((r) => r.id === target)!;
      expect(points[0]).toEqual({
        x: from.x + from.width,
        y: from.y + from.height / 2,
      });
      expect(points.at(-1)).toEqual({ x: to.x, y: to.y + to.height / 2 });
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i];
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const r of rects)
          expect(
            Math.max(a.x, b.x) <= r.x ||
              Math.min(a.x, b.x) >= r.x + r.width ||
              Math.max(a.y, b.y) <= r.y ||
              Math.min(a.y, b.y) >= r.y + r.height,
          ).toBe(true);
      }
    }
  });

  it("names the calls that do not lead one step from the focus", () => {
    expect([...busy().layout.side].sort()).toEqual([
      "callee25>caller2",
      "callee3>callee25",
      "caller1>callee9",
    ]);
  });
});
