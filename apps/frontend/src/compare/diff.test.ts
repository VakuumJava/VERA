import { describe, expect, it } from "vitest";
import { diffLines, diffWords, foldRows, type DiffRow } from "./diff";

const rebuild = (rows: DiffRow[], a: string[], b: string[]) => ({
  left: rows.flatMap((r) => ("left" in r ? [a[r.left]] : [])),
  right: rows.flatMap((r) => ("right" in r ? [b[r.right]] : [])),
});

describe("line diff", () => {
  it("reconstructs both sides and only equates equal lines", () => {
    // A fixed generator keeps failures reproducible.
    let seed = 7;
    const next = (n: number) =>
      (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round++) {
      const make = () =>
        Array.from({ length: next(14) }, () => "abcd"[next(4)]);
      const a = make(),
        b = make();
      const { rows, complete } = diffLines(a, b);
      expect(complete).toBe(true);
      expect(rebuild(rows, a, b)).toEqual({ left: a, right: b });
      for (const row of rows)
        if (row.kind === "same") expect(a[row.left]).toBe(b[row.right]);
      // The longest common subsequence gives the minimum possible edits.
      const table = Array.from({ length: a.length + 1 }, () =>
        Array(b.length + 1).fill(0),
      );
      for (let i = 1; i <= a.length; i++)
        for (let j = 1; j <= b.length; j++)
          table[i][j] =
            a[i - 1] === b[j - 1]
              ? table[i - 1][j - 1] + 1
              : Math.max(table[i - 1][j], table[i][j - 1]);
      expect(rows.filter((r) => r.kind === "same").length).toBe(
        table[a.length][b.length],
      );
    }
  });
  it("reports when the bounded search gave up", () => {
    const a = Array.from({ length: 40 }, (_, i) => `a${i}`),
      b = Array.from({ length: 40 }, (_, i) => `b${i}`);
    const result = diffLines(["same", ...a], ["same", ...b], 10);
    expect(result.complete).toBe(false);
    expect(result.rows[0].kind).toBe("same");
    expect(result.rows.slice(1).every((r) => r.kind === "changed")).toBe(true);
  });
  it("marks the changed words", () => {
    const left = "x = a + 83;",
      right = "x = a ^ 90;";
    const words = diffWords(left, right);
    expect(words.left.map(([s, e]) => left.slice(s, e))).toEqual(["+", "83"]);
    expect(words.right.map(([s, e]) => right.slice(s, e))).toEqual(["^", "90"]);
  });
  it("folds long unchanged stretches", () => {
    const a = Array.from({ length: 30 }, (_, i) => `line ${i}`),
      b = a.map((line, i) => (i === 15 ? "changed" : line));
    const folded = foldRows(diffLines(a, b).rows, 2);
    expect(folded.filter((r) => "hidden" in r)).toEqual([
      { hidden: 13, from: 0 },
      { hidden: 12, from: 18 },
    ]);
    expect(folded.filter((r) => "row" in r)).toHaveLength(5);
    expect(foldRows(diffLines(a, a).rows)).toEqual([{ hidden: 30, from: 0 }]);
  });
});
