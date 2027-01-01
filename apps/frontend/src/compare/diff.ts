export type DiffRow =
  | { kind: "same"; left: number; right: number }
  | { kind: "changed"; left: number; right: number }
  | { kind: "removed"; left: number }
  | { kind: "added"; right: number };

// Myers' O(ND) edit script over whole lines. The search is bounded: past the
// limit the remaining lines are reported as replaced, never as equal.
function edits(a: string[], b: string[], limit: number) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const left = a.slice(head, a.length - tail),
    right = b.slice(head, b.length - tail);
  const n = left.length,
    m = right.length,
    most = Math.min(n + m, limit);
  const offset = most + 1;
  let frontier = new Int32Array(2 * most + 3);
  const trace: Int32Array[] = [];
  let found = n === 0 && m === 0 ? 0 : -1;
  for (let d = 0; found < 0 && d <= most; d++) {
    trace.push(frontier.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d ||
        (k !== d && frontier[offset + k - 1] < frontier[offset + k + 1])
          ? frontier[offset + k + 1]
          : frontier[offset + k - 1] + 1;
      while (x < n && x - k < m && left[x] === right[x - k]) x++;
      frontier[offset + k] = x;
      if (x >= n && x - k >= m) {
        found = d;
        break;
      }
    }
  }
  const pairs: [number, number][] = [];
  if (found > 0) {
    let x = n,
      y = m;
    for (let d = found; d > 0; d--) {
      frontier = trace[d];
      const k = x - y;
      const from =
        k === -d ||
        (k !== d && frontier[offset + k - 1] < frontier[offset + k + 1])
          ? k + 1
          : k - 1;
      const px = frontier[offset + from],
        py = px - from;
      while (x > px && y > py) pairs.push([--x, --y]);
      x = px;
      y = py;
    }
    while (x > 0 && y > 0) pairs.push([--x, --y]);
    pairs.reverse();
  }
  const same: [number, number][] = [];
  for (let i = 0; i < head; i++) same.push([i, i]);
  for (const [x, y] of pairs) same.push([x + head, y + head]);
  for (let i = tail; i > 0; i--) same.push([a.length - i, b.length - i]);
  return { same, complete: found >= 0 };
}

export function diffLines(a: string[], b: string[], limit = 2000) {
  const { same, complete } = edits(a, b, limit);
  const rows: DiffRow[] = [];
  let left = 0,
    right = 0;
  const flush = (toLeft: number, toRight: number) => {
    while (left < toLeft && right < toRight)
      rows.push({ kind: "changed", left: left++, right: right++ });
    while (left < toLeft) rows.push({ kind: "removed", left: left++ });
    while (right < toRight) rows.push({ kind: "added", right: right++ });
  };
  for (const [x, y] of same) {
    flush(x, y);
    rows.push({ kind: "same", left: left++, right: right++ });
  }
  flush(a.length, b.length);
  return { rows, complete };
}

// The differing words inside one replaced line, as [start, end) ranges.
export function diffWords(a: string, b: string) {
  const split = (s: string) => s.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const left = split(a),
    right = split(b);
  const { same } = edits(left, right, 400);
  const ranges = (words: string[], kept: Set<number>) => {
    const result: [number, number][] = [];
    let at = 0;
    words.forEach((word, i) => {
      if (!kept.has(i)) {
        const last = result.at(-1);
        if (last?.[1] === at) last[1] += word.length;
        else result.push([at, at + word.length]);
      }
      at += word.length;
    });
    return result;
  };
  return {
    left: ranges(left, new Set(same.map((p) => p[0]))),
    right: ranges(right, new Set(same.map((p) => p[1]))),
  };
}

// Unchanged stretches longer than the context collapse to one marker.
export function foldRows(rows: DiffRow[], context = 3) {
  const keep = new Uint8Array(rows.length);
  rows.forEach((row, i) => {
    if (row.kind === "same") return;
    for (
      let j = Math.max(0, i - context);
      j <= Math.min(rows.length - 1, i + context);
      j++
    )
      keep[j] = 1;
  });
  const folded: (
    | { row: DiffRow; index: number }
    | { hidden: number; from: number }
  )[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (keep[i]) {
      folded.push({ row: rows[i], index: i });
      continue;
    }
    let end = i;
    while (end < rows.length && !keep[end]) end++;
    if (end - i === 1) folded.push({ row: rows[i], index: i });
    else folded.push({ hidden: end - i, from: i });
    i = end - 1;
  }
  return folded;
}
