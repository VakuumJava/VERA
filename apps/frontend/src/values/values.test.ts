import { describe, expect, it } from "vitest";
import type {
  CodeToken,
  FunctionDetail,
  Operand,
  Operation,
} from "../lib/types";
import { aliasKey, isRelated, readerLines, variableRows } from "../code/reader";
import {
  byteQuery,
  explicitAddress,
  integerQuery,
  localSearch,
} from "../lib/search";
import {
  indexValues,
  lineForAddress,
  opValue,
  returnValue,
  samplePreview,
  tokenAt,
  tokenValue,
  valueFormats,
} from "./values";

const number: Operand = {
  id: "const:7:4",
  size: 4,
  text: "0x7",
  space: "const",
  constant: "0x7",
};
const v: Operand = {
  id: "initial",
  size: 4,
  text: "i",
  space: "register",
  constant: null,
  symbol_id: "9223372036854775812",
};
const next = { ...v, id: "next" };
const copy: Operation = {
  id: "copy",
  opcode: "COPY",
  address: "0x1010",
  block: "A",
  inputs: [number],
  output: v,
};
const add: Operation = {
  id: "add",
  opcode: "INT_ADD",
  address: "0x1020",
  block: "A",
  inputs: [v, v],
  output: next,
};
const returned: Operation = {
  id: "ret",
  opcode: "RETURN",
  address: "0x1024",
  block: "A",
  inputs: [number, next],
  output: null,
};
const decl: CodeToken = {
  text: "i",
  line: 1,
  column: 6,
  end_column: 7,
  kind: "variable",
  symbol_id: v.symbol_id,
  role: "declaration",
  address: null,
  operation_id: null,
};
const assign: CodeToken = {
  ...decl,
  line: 3,
  column: 1,
  end_column: 2,
  role: "write",
  address: "0x1010",
  value_id: v.id,
  operation_id: "copy",
};
const use: CodeToken = {
  ...assign,
  role: "read",
  line: 4,
  column: 5,
  end_column: 6,
  address: "0x1020",
  operation_id: "add",
};
const result: CodeToken = {
  ...assign,
  line: 4,
  value_id: next.id,
  address: "0x1020",
  operation_id: "add",
};
const fn: FunctionDetail = {
  pseudocode:
    'uint i;\nuint i_local;\ni = 7;\ni = i + i;\nprint("i,ii");\nreturn i;\n',
  address: "0x1000",
  warnings: [],
  name: "fixture",
  size: 40,
  external: false,
  source: "test",
  language: "test",
  imagebase: "0x0",
  values: {},
  annotation: null,
  xrefs: [],
  cfg: { nodes: [], edges: [] },
  line_map: [
    {
      ...decl,
      kind: "type",
      column: 1,
      end_column: 5,
      text: "uint",
      symbol_id: null,
    },
    decl,
    { ...decl, text: "i_local", line: 2, end_column: 13, symbol_id: "100" },
    assign,
    result,
    use,
    { ...use, column: 9, end_column: 10 },
    {
      ...decl,
      kind: "literal",
      symbol_id: null,
      line: 5,
      column: 7,
      end_column: 13,
      text: '"i,ii"',
    },
    {
      ...use,
      line: 6,
      column: 8,
      end_column: 9,
      value_id: next.id,
      address: "0x1024",
      operation_id: "ret",
    },
  ],
  operations: [copy, add, returned],
  instructions: [
    {
      address: "0x1010",
      text: "MOV EAX,0x7",
      mnemonic: "MOV",
      bytes: "",
      pcode: [],
    },
    {
      address: "0x1020",
      text: "ADD EAX,EAX",
      mnemonic: "ADD",
      bytes: "",
      pcode: [],
    },
  ],
};

describe("SSA inspection", () => {
  it("keeps assignments separate and counts a repeated input once per operation", () => {
    const { producers, uses, symbols } = indexValues(fn);
    expect(producers.get(next.id)).toBe(add);
    expect(producers.get(v.id)).toBe(copy);
    expect(uses.get(v.id)).toEqual([add]);
    expect(symbols.get(v.symbol_id!)).toEqual(new Set(["initial", "next"]));
    expect(returnValue(fn)).toBe(next);
    expect(
      returnValue({ ...fn, operations: [...fn.operations, returned] }),
    ).toBeNull();
    expect(opValue(returned)).toBe(next);
    expect(
      opValue({ ...returned, opcode: "STORE", inputs: [v, v, number] }),
    ).toBe(number);
    expect(lineForAddress(fn, "0x1010", "copy")).toBe(3);
    expect(lineForAddress(fn, "0x1044", null)).toBeUndefined();
  });
  it("selects the exact token, never an adjacent name or synthetic literal", () => {
    expect(tokenAt(fn.line_map, 4, 5)).toBe(use);
    expect(tokenAt(fn.line_map, 4, 6)).toBeUndefined();
    expect(tokenValue(use, fn)).toBe("initial");
    expect(tokenValue(result, fn)).toBe("next");
    expect(
      tokenValue({ ...decl, kind: "literal", operation_id: "add" }, fn),
    ).toBeUndefined();
    expect(
      tokenValue({ ...decl, kind: "keyword", operation_id: "ret" }, fn),
    ).toBe("next");
    expect(isRelated(use, { token: result })).toBe(true);
    expect(isRelated({ ...use, symbol_id: "other" }, { token: result })).toBe(
      false,
    );
  });
  it("uses UTF-16 columns including astral characters", () => {
    const row = { ...assign, line: 1, column: 6, end_column: 7 };
    const detail = {
      ...fn,
      pseudocode: "/*😀*/i",
      line_map: [{ ...row, column: 7, end_column: 8 }],
    };
    const alias = { [aliasKey("one", detail, row)]: "count" };
    expect(readerLines(detail, "one", alias)[0].text).toBe("/*😀*/count");
  });
  it("renames only one local symbol and preserves line numbers, strings and RAW", () => {
    const names = { [aliasKey("one", fn, decl)]: "total" };
    const rows = readerLines(fn, "one", names);
    expect(rows.map((r) => r.text)).toEqual([
      "unsigned int total;",
      "total = 7;",
      "total = total + total;",
      'print("i,ii");',
      "return total;",
    ]);
    expect(rows[2].line).toBe(4);
    expect(readerLines(fn, "two", names)[0].text).toBe("unsigned int i;");
    expect(
      readerLines({ ...fn, warnings: ["Incomplete"] }, "one", names)[1].text,
    ).toBe("uint i_local;");
    const vars = variableRows(fn, "one", names);
    expect(vars).toHaveLength(1);
    expect(vars[0].writes).toBe(2);
    expect(vars[0].label).toBe("total");
    expect([...vars[0].values]).toEqual(["initial", "next"]);
    expect(fn.pseudocode.startsWith("uint i;")).toBe(true);
  });
});

describe("integer display and search", () => {
  it("applies one checked example only to the SSA values present in its trace", () => {
    const sample = {
      inputs: { arg: "0x7" },
      value: "0xe",
      trace: [
        {
          id: next.id,
          operation_id: add.id,
          opcode: add.opcode,
          value: "0xe",
          width: 32,
          address: add.address,
          line: null,
        },
      ],
    };
    const preview = samplePreview(sample, [
      { id: "arg", label: "x", name: "arg0", width: 32 },
    ]);
    expect(preview.values.get(next.id)).toBe("0xe");
    expect(preview.values.get("arg")).toBe("0x7");
    expect(preview.values.has(v.id)).toBe(false);
    expect(preview.summary).toContain("x = 0x7");
    expect(fn.values).toEqual({});
  });
  it("keeps all 64 bits and decodes the least significant byte first", () => {
    const f = valueFormats("0xffffffffffffff41", 64);
    expect(f.unsigned).toBe("18446744073709551425");
    expect(f.signed).toBe("-191");
    expect(f.hex).toBe("0xffffffffffffff41");
    expect(f.binary).toHaveLength(64);
    expect(f.ascii).toBe("A·······");
    expect(valueFormats("0x44434241", 32).ascii).toBe("ABCD");
    expect(valueFormats("0x80", 8).signed).toBe("-128");
    expect(valueFormats("0", 16).hex).toBe("0x0000");
  });
  it("separates exact byte strings, scalars and address jumps", () => {
    for (const q of ["-1", "0x23", "+42", "0b001"])
      expect(integerQuery(q)).toBe(true);
    for (const q of ["-", "1.5", "3e2", "7f 45", "0B"])
      expect(integerQuery(q)).toBe(false);
    for (const q of [
      "7f 45 4C 46",
      "0x07ff",
      "ff",
      "7f ??",
      "e8 ? ? ? ?",
      "4? 8b",
    ])
      expect(byteQuery(q)).toBe(true);
    for (const q of ["7 f", "xx", "0x1", "---", "?? ??", "?"])
      expect(byteQuery(q)).toBe(false);
    expect(explicitAddress("fFfFFffFfffFfffF")).toBe("0xffffffffffffffff");
    expect(explicitAddress("0x12")).toBe("0x12");
    expect(explicitAddress("83")).toBeNull();
  });
  it("searches readable names, hidden RAW lines, ASM and P-code literally", () => {
    const rows = readerLines(fn, "one", {
      [aliasKey("one", fn, decl)]: "total",
    });
    expect(localSearch(fn, rows, "TOTAL = 7")[0]).toMatchObject({
      address: "0x1010",
      line: 3,
      raw: false,
    });
    expect(localSearch(fn, rows, "i_local")[0]).toMatchObject({
      line: 2,
      raw: true,
    });
    expect(localSearch(fn, rows, "mov eax")[0].pane).toBe("assembly");
    expect(localSearch(fn, rows, "int_add")[0].op).toBe("add");
    expect(localSearch(fn, rows, "i", 2)).toHaveLength(2);
    expect(localSearch(fn, rows, ".*")).toHaveLength(0);
  });
});
