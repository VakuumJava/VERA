import { it, expect } from "vitest";
import type { Translation, ValueSample } from "../lib/types";
import { listingMatches } from "./listingSearch";

const source = "xor al, 0x53\nret";
const program: Translation = {
  width: 8,
  header: "",
  code: "",
  returned: true,
  architecture: "intel",
  warnings: [],
  output: {
    id: "line:1",
    text: "mixed",
    size: 1,
    constant: null,
    space: "register",
  },
  listing: [
    {
      line: 1,
      address: null,
      value_id: "line:1",
      register: "al",
      name: "mixed",
      expression: "al ^ 0x53U",
    },
  ],
  operations: [
    {
      id: "step:1",
      opcode: "INT_XOR",
      inputs: [
        {
          id: "input:al",
          text: "al",
          size: 1,
          constant: null,
          space: "register",
        },
        {
          id: "const:53:1",
          text: "0x53",
          size: 1,
          constant: "0x53",
          space: "const",
        },
      ],
      output: {
        id: "line:1",
        text: "mixed",
        size: 1,
        constant: null,
        space: "register",
      },
    },
  ],
  values: {
    "line:1": {
      status: "computed",
      value: null,
      inputs: ["input:al"],
      expression: "(al ^ 0x53)",
    },
  },
};
const trace: ValueSample["trace"] = [
  {
    id: "line:1",
    operation_id: "step:1",
    address: null,
    line: 1,
    opcode: "INT_XOR",
    value: "0xff",
    width: 8,
  },
];
it("matches generated names, constants and signed examples without number substrings", () => {
  for (const text of [
    "xor",
    "MIXED",
    "83",
    "0X53",
    "0b1010011",
    "255",
    "-0x1",
    "-1",
  ])
    expect(listingMatches(source, text, program, trace)).toEqual([
      { line: 1, id: "line:1" },
    ]);
  for (const text of ["53", "3", "5", "-257", "0xffff", "", ".*"])
    expect(listingMatches(source, text, program, trace)).toEqual([]);
  expect(listingMatches(source, "-1", program, null)).toEqual([]);
});
it("keeps source lines searchable after a translation error", () => {
  expect(
    listingMatches(
      "first\nunsupported operation\n\noperation two",
      "operation",
      null,
      null,
    ),
  ).toEqual([
    { line: 2, id: null },
    { line: 4, id: null },
  ]);
  expect(listingMatches(source, "ret", program, null)).toEqual([
    { line: 2, id: null },
  ]);
});
