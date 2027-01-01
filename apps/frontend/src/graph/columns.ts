import type { Box, Link, Placed, Point } from "./layout";

// A layer this tall no longer fits a screen at a readable size.
export const TALL = 14;
const ROW = 14, // free space between two functions in a column
  GUTTER = 64, // free space between two columns
  OUT = 16, // where lines leave a column, from its right edge
  IN = 26, // where lines enter a column, from its left edge
  RAIL = 30; // distance of the shared rails above and below the graph

export interface Columns extends Placed {
  // Calls that do not lead one step away from the focused function.
  side: Set<string>;
}

// Call graphs of busy functions: callers left, callees right, one block of
// columns per call distance. Lines share trunks between the columns and one
// rail above them, so a hundred calls stay as readable as five.
export function columns(
  boxes: Box[],
  links: Link[],
  distance: Map<string, number>,
  rank: (id: string) => string | number = () => 0,
): Columns {
  const levels = new Map<number, Box[]>();
  for (const box of boxes) {
    const level = distance.get(box.id) ?? 0;
    const list = levels.get(level);
    if (list) list.push(box);
    else levels.set(level, [box]);
  }
  const near = new Map<string, string[]>();
  const side = new Set<string>();
  for (const { id, source, target } of links) {
    const from = distance.get(source) ?? 0,
      to = distance.get(target) ?? 0;
    if (to - from !== 1) {
      side.add(id);
      continue;
    }
    // The end that is farther from the focus is placed next to the other one.
    const [inner, outer] = to > 0 ? [source, target] : [target, source];
    const list = near.get(outer);
    if (list) list.push(inner);
    else near.set(outer, [inner]);
  }

  // Order every level by the first function that leads to it.
  const order = new Map<string, number>();
  const compare = (a: string | number, b: string | number) =>
    a < b ? -1 : a > b ? 1 : 0;
  for (const level of [...levels.keys()].sort(
    (a, b) => Math.abs(a) - Math.abs(b),
  )) {
    const first = (id: string) =>
      Math.min(...(near.get(id) ?? []).map((n) => order.get(n) ?? 0), Infinity);
    const sorted = levels
      .get(level)!
      .map((box) => ({ box, first: first(box.id), rank: rank(box.id) }))
      .sort((a, b) => compare(a.first, b.first) || compare(a.rank, b.rank))
      .map(({ box }) => box);
    sorted.forEach((box, i) => order.set(box.id, i));
    levels.set(level, sorted);
  }

  const positions = new Map<string, Point>();
  const column = new Map<string, number>();
  const size = new Map(boxes.map((box) => [box.id, box]));
  const lefts: number[] = [],
    rights: number[] = [];
  let x = 0,
    top = 0,
    bottom = 0;
  for (const level of [...levels.keys()].sort((a, b) => a - b)) {
    const all = levels.get(level)!;
    const rows = Math.max(TALL, Math.ceil(Math.sqrt(all.length * 2.2)));
    const count = Math.ceil(all.length / rows);
    const per = Math.ceil(all.length / count);
    for (let i = 0; i < count; i++) {
      // Callers grow to the left, so the first ones stay beside the focus.
      const part = level < 0 ? count - 1 - i : i;
      const list = all.slice(part * per, (part + 1) * per);
      const width = Math.max(...list.map((box) => box.width));
      const height = list.reduce((sum, box) => sum + box.height + ROW, 0) - ROW;
      let y = -height / 2;
      for (const box of list) {
        // Every line meets its function at the trunk side of the column.
        positions.set(box.id, { x: level < 0 ? x + width - box.width : x, y });
        column.set(box.id, lefts.length);
        y += box.height + ROW;
      }
      top = Math.min(top, -height / 2);
      bottom = Math.max(bottom, height / 2);
      lefts.push(x);
      rights.push(x + width);
      x += width + GUTTER;
    }
  }

  const routes = new Map<string, Point[]>();
  for (const { id, source, target } of links) {
    const from = positions.get(source),
      to = positions.get(target);
    if (!from || !to) continue;
    const a = size.get(source)!,
      b = size.get(target)!;
    const start = { x: from.x + a.width, y: from.y + a.height / 2 },
      end = { x: to.x, y: to.y + b.height / 2 };
    const at = column.get(source)!,
      goal = column.get(target)!;
    const leave = rights[at] + OUT,
      enter = lefts[goal] - IN;
    const rail = goal > at ? top - RAIL : bottom + RAIL;
    const points =
      goal === at + 1
        ? [start, { x: enter, y: start.y }, { x: enter, y: end.y }, end]
        : [
            start,
            { x: leave, y: start.y },
            { x: leave, y: rail },
            { x: enter, y: rail },
            { x: enter, y: end.y },
            end,
          ];
    routes.set(id, straight(points));
  }
  // The layout starts at 0, 0 like every other one.
  const shift = RAIL - top;
  for (const point of positions.values()) point.y += shift;
  for (const [id, points] of routes)
    routes.set(
      id,
      points.map((p) => ({ x: p.x, y: p.y + shift })),
    );
  return {
    positions,
    routes,
    side,
    width: x - GUTTER,
    height: bottom - top + RAIL * 2,
  };
}

// Drops corners that lie on a straight line.
function straight(points: Point[]) {
  return points.filter((p, i) => {
    const a = points[i - 1],
      b = points[i + 1];
    if (!a || !b) return true;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}
