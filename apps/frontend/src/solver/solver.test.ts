import { describe, it, expect } from "vitest";
import { detect, formatBytes, labels, parse, type Format } from "./formats";
import { fromSelection, sample } from "./examples";
import {
  checkReferenceInput,
  diagnostic,
  parseEvents,
  standardInput,
} from "./runner";
import {
  expressionFile,
  selectedWidth,
  fragmentLimit,
  arrayFragment,
  comparisonAt,
  hasArrayChecks,
} from "../lib/solver";

describe("solver data conversion", () => {
  it("roundtrips every byte in the binary representations", () => {
    const data = Uint8Array.from({ length: 256 }, (_, i) => i);
    for (const format of Object.keys(labels) as Format[]) {
      if (format === "utf8") continue;
      expect(parse(formatBytes(data, format), format)).toEqual(data);
    }
  });
  it("supports UTF-8 including a BOM, non-ASCII and NUL", () => {
    const text = "\uFEFFСова\n\0🦉";
    const data = parse(text, "utf8");
    expect(formatBytes(data, "utf8")).toBe(text);
    expect(() => formatBytes(Uint8Array.of(0xff), "utf8")).toThrow("UTF-8");
  });
  it("preserves leading zeroes and distinguishes explicit bit notation from hex", () => {
    const bytes = Uint8Array.of(0, 0x56, 0xff);
    expect(parse("0b00000000 01010110 11111111", "bits")).toEqual(bytes);
    expect(parse("000000000101011011111111", "bits")).toEqual(bytes);
    expect(formatBytes(bytes, "bits")).toBe("00000000 01010110 11111111");
    expect(detect("01010110")).toBe("hex");
    expect(detect("0b01010110")).toBe("bits");
    expect(detect("%00%56%FF")).toBe("percent");
    expect(parse("%00%56%ff", "percent")).toEqual(bytes);
    expect(formatBytes(bytes, "percent")).toBe("%00%56%FF");
    for (const bad of ["0b1", "0101 0101", "000000001", "11111112"])
      expect(() => parse(bad, "bits")).toThrow();
    for (const bad of ["%00%", "%f", "%fe+01", "%2g"])
      expect(() => parse(bad, "percent")).toThrow();
  });
  it("checks the Base64URL alphabet, canonical padding and trailing bits", () => {
    const bytes = Uint8Array.of(251, 255);
    expect(formatBytes(bytes, "base64url")).toBe("-_8");
    expect(parse("-_8", "base64url")).toEqual(bytes);
    expect(parse("-_8=", "base64url")).toEqual(bytes);
    for (const bad of ["+/8=", "A", "ab=cd", "AB", "-_8==", "ZA="])
      expect(() => parse(bad, "base64url")).toThrow();
  });
  it("recognizes explicit byte formats and mixed decimal / hex lists", () => {
    const data = Uint8Array.of(0, 17, 255);
    expect(parse("[0, 17, 0xff,]", "array")).toEqual(data);
    expect(parse("0x00 11 FF", "hex")).toEqual(data);
    expect(parse("\\x00\\x11\\xff", "escaped")).toEqual(data);
    expect(detect("[0, 17, 0xff]")).toBe("array");
    expect(detect("56 45 52 41")).toBe("hex");
    expect(detect("\\x00\\xFF")).toBe("escaped");
    expect(detect("VERA")).toBe("utf8");
  });
  it("does not coerce invalid bytes or evaluate expressions", () => {
    for (const invalid of [
      "256",
      "-1",
      "1+7",
      "[1,2",
      "[4,,5]",
      "0999",
      "NaN",
      "undefined",
    ])
      expect(() => parse(invalid, "array")).toThrow();
    for (const invalid of ["f", "a a", "11.00", "0x"])
      expect(() => parse(invalid, "hex")).toThrow();
    for (const invalid of ["zz", "//8", "AB==", "%%%"])
      expect(() => parse(invalid, "base64")).toThrow();
    expect(() => parse("\\x0g", "escaped")).toThrow();
  });
});
describe("solver transfers", () => {
  it("counts the decoded bytes that a generated map reads from stdin", () => {
    const referenceInput = { name: "palette", bytes: 3, source: "generated" };
    const check = (stdin: string, source = referenceInput.source) =>
      checkReferenceInput({
        language: "python",
        referenceInput,
        source,
        stdin,
      });
    expect(check("")).toMatchObject({
      count: 0,
      issue: expect.stringContaining("palette"),
    });
    expect(check(" \t\n")).toMatchObject({ count: 0 });
    expect(check("00\t41\r\nFF ")).toMatchObject({ count: 3, issue: null });
    expect(check("0041ff")).toMatchObject({ count: 3, issue: null });
    for (const bad of ["f", "0 041ff", "0x0041ff", "00\u00a041ff", "00zzff"])
      expect(check(bad)).toMatchObject({
        count: null,
        issue: expect.stringContaining("hex pairs"),
      });
    for (const bad of ["0041", "0041ff00"])
      expect(check(bad)?.issue).toContain("3 bytes");
    expect(check("", "edited")).toBeNull();
    expect(
      checkReferenceInput({
        language: "python",
        source: "generated",
        stdin: "",
      }),
    ).toBeNull();
  });
  it("keeps the map input check through edits and reopening older Python exports", () => {
    const header =
      "# VERA REIT | byte permutation, one hexadecimal buffer on stdin\n";
    const program = `import sys
ORDER = (1, 0)
def restore(data):
    if len(data) != len(ORDER):
        raise ValueError("unexpected size")
    return bytes(data[j] for j in ORDER)
if __name__ == "__main__":
    print(restore(bytes.fromhex(sys.stdin.read())).hex())
`;
    const referenceInput = {
      name: "palette",
      bytes: 2,
      source: header + program,
    };
    const check = (source: string) =>
      checkReferenceInput({
        language: "python",
        source,
        stdin: "",
        referenceInput,
      });
    const saved = {
      language: "python" as const,
      source: header + program,
      stdin: "",
    };
    expect(checkReferenceInput(saved)?.issue).toBe("Enter 2 bytes in hex.");
    expect(checkReferenceInput({ ...saved, language: "c" })).toBeNull();
    expect(checkReferenceInput({ ...saved, source: program })).toBeNull();
    expect(check(program + "# edited\n")?.issue).toContain(
      "2 bytes in hex for palette",
    );
    expect(
      check(program.replace("(1, 0)", "(\n  0,  # first\n)"))?.issue,
    ).toContain("1 byte in hex");
    for (const source of [
      program.replace("sys.stdin.read()", "'41 42'"),
      program.replace(
        "print(restore(bytes.fromhex(sys.stdin.read())).hex())",
        "data = bytes.fromhex(sys.stdin.read()) or b'AB'",
      ),
      program.replace("print(restore", "# print(restore"),
      program.replace("(1, 0)", "(0)"),
      program.replace("(1, 0)", "(0, 0)"),
      program.replace("(1, 0)", "tuple(range(5))"),
      program + "ORDER = (0,)\n",
      "print(42)",
    ])
      expect(check(source)).toBeNull();
  });
  it("recognizes indexed C comparisons outside of comments and strings", () => {
    expect(hasArrayChecks('puts("row[0] == data[1]");')).toBe(false);
    expect(hasArrayChecks("x += 1; // row[0] == data[1]")).toBe(false);
    expect(hasArrayChecks("if (row[0] /*a*/ == (data[1]))")).toBe(true);
    expect(hasArrayChecks("if (row[0] == 1)")).toBe(false);
    const fragment = fromSelection(
      { source: "return row[0] == data[0];", startLine: 5 },
      { name: "check.c", language: "c", source: "", stdin: "0xef" },
    );
    expect(fragment).toMatchObject({
      mode: "bytes",
      language: "c",
      startLine: 5,
      target: "",
    });
  });
  it("captures the precise, bounded RAW text even from a READ tab", () => {
    const fn = {
      name: "main",
      address: "0x123456789abcdef0" as const,
      pseudocode: "\n  if (a[0]==b[0])\n     return 1;\n\n",
    };
    const fragment = arrayFragment(fn, "binary", true);
    expect(fragment?.source).toBe(fn.pseudocode.trimEnd());
    expect(fragment?.listing).toMatchObject({
      functionAddress: fn.address,
      fromRead: true,
      range: {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 3,
        endColumn: 15,
      },
    });
    expect(
      arrayFragment(
        { ...fn, pseudocode: "\n".repeat(256) + fn.pseudocode },
        "binary",
      ),
    ).toBeNull();
    expect(
      arrayFragment({ ...fn, pseudocode: "return a[0] + b[0];" }, "binary"),
    ).toBeNull();
  });
  it("distinguishes comparison columns on one line and on a wrapped term", () => {
    const fields = {
      before: null,
      after: null,
      address: null,
      forward: "",
      inverse: "",
    };
    const trace = [
      { ...fields, line: 24, column: 22, end_line: 26, end_column: 8 },
      { ...fields, line: 24, column: 4, end_line: 24, end_column: 18 },
    ];
    expect(comparisonAt(trace, { line: 24, column: 4 })).toBe(1);
    expect(comparisonAt(trace, { line: 24, column: 18 })).toBe(-1);
    expect(comparisonAt(trace, { line: 24, column: 22 })).toBe(0);
    expect(comparisonAt(trace, { line: 25, column: 1 })).toBe(0);
    expect(comparisonAt(trace, { line: 26, column: 7 })).toBe(0);
    expect(comparisonAt(trace, { line: 26, column: 8 })).toBe(-1);
  });
  it("suggests a width only for the selected variables that agree", () => {
    const range = {
      startLineNumber: 2,
      startColumn: 3,
      endLineNumber: 3,
      endColumn: 4,
    };
    const token = (line: number, column: number, size?: number) => ({
      line,
      column,
      end_column: column + 1,
      size,
      kind: "variable" as const,
      address: null,
      operation_id: null,
      text: "x",
    });
    expect(
      selectedWidth(
        [token(2, 2, 1), token(2, 3, 2), token(3, 3, 2), token(3, 4, 8)],
        range,
      ),
    ).toBe(16);
    expect(
      selectedWidth([token(2, 3, 4), token(2, 6, 8)], range),
    ).toBeUndefined();
    expect(selectedWidth([token(2, 3, 4), token(3, 3)], range)).toBeUndefined();
    expect(selectedWidth([token(2, 3, 12)], range)).toBeUndefined();
    const read = { ...token(2, 3), value_id: "v1" };
    const index = new Map([["v1", { size: 1 }]]);
    expect(selectedWidth([read], range, index)).toBe(8);
    expect(selectedWidth([{ ...read, size: 4 }], range, index)).toBeUndefined();
  });
  it("catches oversized fragments before sending source, stdin or a known key", () => {
    expect(
      fragmentLimit("x".repeat(8192), "1".repeat(16384), "0".repeat(512)),
    ).toBeNull();
    expect(fragmentLimit("x".repeat(8193))).toContain("8,192");
    expect(fragmentLimit("\n".repeat(256))).toContain("256 lines");
    expect(fragmentLimit("x", "1".repeat(16385))).toContain("16,384");
    expect(fragmentLimit("x", "1", "a".repeat(513))).toContain("512");
  });
  it("keeps a script unchanged and gives C an explicit driver", () => {
    expect(expressionFile("print(17)", "sample.py").source).toBe("print(17)");
    const c = "uint64_t compute(uint32_t a, uint64_t b) { return a+b; }\n";
    const doc = expressionFile(c, "expr.c", ["0x01", "0xffffffffffffffff"]);
    expect(doc.stdin).toBe("0x01 0xffffffffffffffff");
    expect(doc.source).toContain("compute(arg0, arg1)");
    expect(expressionFile(c, "expr.c", ["0x01"]).stdin).toBe("");
  });
  it("preserves starting lines and derives the source mode without guessing outputs", () => {
    const file = sample("python");
    const bytes = fromSelection(
      { source: "x = bytes(v ^ 3 for v in x)", startLine: 78 },
      file,
    );
    expect([bytes.mode, bytes.startLine, bytes.target]).toEqual([
      "bytes",
      78,
      "",
    ]);
    const word = fromSelection(
      { source: "uint64_t y = x ^ 5;", startLine: 2 },
      sample("c"),
    );
    expect([word.mode, word.width]).toEqual(["integer", 64]);
  });
  it("keeps stdout and diagnostics separate and records the exit code", () => {
    const log = parseEvents(
      '{"type":"stage","phase":"run"}\n{"type":"output","channel":"stdout","text":"abc"}\n{"type":"output","channel":"stderr","text":"error"}\n{"type":"done","status":"error","exit_code":2}',
      { rev: 4, phase: null, stdout: "", stderr: "" },
    );
    expect([
      log.rev,
      log.phase,
      log.stdout,
      log.stderr,
      log.result?.exit_code,
    ]).toEqual([4, "run", "abc", "error", 2]);
    expect(diagnostic("solver.cpp:12:3: error")).toEqual({
      line: 12,
      column: 3,
    });
    expect(diagnostic('File "/work/solver.py", line 6')).toEqual({
      line: 6,
      column: 1,
    });
    expect(diagnostic("at /work/solver.js:5:7")).toEqual({
      line: 5,
      column: 7,
    });
  });
});
import { compareOutput } from "./comparison";
describe("local expected output", () => {
  it("ignores one trailing newline and preserves spaces, extra blank lines and Unicode columns", () => {
    const check = (actual: string) =>
      compareOutput(actual, { mode: "text", value: "V\n🦉!" });
    expect(check("V\r\n🦉!\r\n").equal).toBe(true);
    expect(check("V\n🦉?").label).toBe("Diff at 2:2");
    expect(check("V \n🦉!").label).toBe("Diff at 1:2");
    expect(check("V\n🦉!\n\n").equal).toBe(false);
    expect(check("V\n").detail).toContain("end of output");
  });
  it("compares hex by bytes and reports the first difference, including length", () => {
    const check = (actual: string) =>
      compareOutput(actual, { mode: "hex", value: "00ff11" });
    expect(check("0x00 FF 11\n").equal).toBe(true);
    expect(check("00fe11")).toMatchObject({
      equal: false,
      label: "Byte 2 differs",
    });
    expect(check("00fe11").detail).toContain("0xff, received 0xfe");
    expect(check("00ff").label).toBe("Byte 3 differs");
    expect(check("zz").label).toBe("Invalid output");
    expect(compareOutput("00", { mode: "hex", value: "0" }).equal).toBe(false);
    expect(compareOutput("\n", { mode: "hex", value: "" }).equal).toBe(true);
  });
  it("keeps the expectation out of stdin, including in keyed programs", () => {
    expect(standardInput({ stdin: "  A\n" })).toBe("  A\n");
    expect(standardInput({ stdin: " 41\n", key: " 11 " })).toBe("41\n11\n");
  });
});
