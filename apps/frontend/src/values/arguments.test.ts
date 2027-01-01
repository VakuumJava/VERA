import { expect, it } from "vitest";
import { declarationValue, isRelated } from "../code/reader";
import type {
  CodeToken,
  FunctionDetail,
  FunctionInfo,
  Operand,
  Operation,
  Xref,
} from "../lib/types";
import {
  bindArgument,
  callerEntry,
  directSites,
  parameterFor,
} from "./arguments";

const param = {
  name: "param_1",
  index: 0,
  type: "int",
  size: 4,
  symbol_id: "s",
};
const declaration: CodeToken = {
  kind: "variable",
  role: "declaration",
  text: param.name,
  symbol_id: "s",
  address: null,
  operation_id: null,
  line: 1,
  column: 10,
  end_column: 17,
};
const site: Xref = {
  direction: "incoming",
  type: "UNCONDITIONAL_CALL",
  name: "source",
  from: "0xffff80000000001a",
  to: "0x2010",
  function_address: "0xffff800000000010",
};
const input: Operand = {
  text: "param_1",
  size: 4,
  constant: null,
  space: "register",
  symbol_id: "s",
  parameter_index: 0,
  id: "in",
};
const target: Operand = {
  text: "scale",
  size: 8,
  constant: null,
  space: "ram",
  id: "target",
};
const literal: Operand = {
  text: "0x1b",
  size: 4,
  constant: "0x1b",
  space: "const",
  id: "n",
};
const fn: FunctionDetail = {
  address: site.to,
  name: "scale",
  external: false,
  parameters: [param],
  source: "IDA Pro",
  size: 32,
  annotation: null,
  language: "C",
  imagebase: "0x0",
  instructions: [],
  cfg: { nodes: [], edges: [] },
  pseudocode: "int scale(int param_1)",
  line_map: [
    declaration,
    { ...declaration, role: "read", line: 3, value_id: "in" },
  ],
  warnings: [],
  xrefs: [site],
  operations: [
    {
      id: "use",
      opcode: "RETURN",
      inputs: [target, input],
      output: null,
      address: "0x2018",
      block: "0",
    },
  ],
  values: {
    in: {
      status: "argument",
      expression: "param_1",
      value: null,
      inputs: ["in"],
    },
  },
};
const op: Operation = {
  id: "call",
  opcode: "CALL",
  address: site.from,
  block: "0",
  inputs: [target, literal],
  output: null,
  callee: {
    address: fn.address,
    name: fn.name,
    source: "IDA Pro",
    external: false,
    size: fn.size,
    call_target: fn.address,
  },
};
const caller: FunctionDetail = {
  ...fn,
  address: site.function_address!,
  name: "source",
  operations: [op],
  xrefs: [],
  pseudocode: "\n  scale(0x1b);",
  line_map: [
    {
      ...declaration,
      role: undefined,
      symbol_id: null,
      kind: "function",
      text: "scale",
      operation_id: "call",
      line: 2,
    },
    {
      ...declaration,
      role: undefined,
      symbol_id: null,
      kind: "literal",
      text: "0x1b",
      operation_id: "call",
      value_id: "n",
      line: 2,
    },
  ],
  values: {
    ...fn.values,
    n: { status: "constant", value: "0x1b", expression: "0x1b", inputs: [] },
  },
};

it("pairs only direct incoming references with their exact request and target", () => {
  const second: Xref = { ...site, from: "0xffff80000000001f" };
  const noise: Xref[] = [
    { ...site, type: "COMPUTED_CALL" },
    { ...site, direction: "outgoing" },
    { ...site, to: "0x2011" },
  ];
  expect(directSites({ ...fn, xrefs: [...noise, site, site, second] })).toEqual(
    [site, second],
  );
  for (const ref of [
    ...noise,
    second,
    { ...site, function_address: "0x2" as const },
  ]) {
    expect(bindArgument(fn, param, ref, caller).value).toBeUndefined();
  }
  for (const operations of [
    [op, op],
    [{ ...op, opcode: "CALLIND" }],
    [{ ...op, callee: null }],
    [{ ...op, callee: { ...op.callee!, call_target: "0x2011" as const } }],
  ]) {
    expect(
      bindArgument(fn, param, site, { ...caller, operations }).value,
    ).toBeUndefined();
  }
  expect(bindArgument(fn, param, site, caller)).toMatchObject({
    call: op,
    token: caller.line_map[1],
    line: 2,
    code: "scale(0x1b);",
    value: "0x1b",
  });
});

it("uses index ranges only as unambiguous hints for old, renamed callers", () => {
  const legacy = { ...site, function_address: null };
  const renamed: FunctionInfo = { ...caller, name: "my_name" };
  expect(callerEntry(legacy, [renamed])).toEqual(caller.address);
  expect(
    callerEntry(legacy, [
      renamed,
      { ...renamed, address: "0xffff800000000019" },
    ]),
  ).toEqual(site.from);
  expect(callerEntry(legacy, [{ ...renamed, source: "LIEF" }])).toEqual(
    site.from,
  );
  expect(callerEntry(legacy, [{ ...renamed, size: 10 }])).toEqual(site.from);
  expect(callerEntry(site, [])).toEqual(caller.address);
});

it("checks parameter order, argument count, and the requested slot", () => {
  const second = { ...param, name: "param_2", index: 1, symbol_id: "q" };
  const pair = { ...fn, parameters: [param, second] };
  const withPair = {
    ...caller,
    operations: [{ ...op, inputs: [target, input, literal] }],
  };
  expect(bindArgument(pair, second, site, caller).reason).toMatch(/count/);
  expect(
    bindArgument(
      { ...pair, parameters: [second, param] },
      second,
      site,
      withPair,
    ).reason,
  ).toMatch(/order/);
  expect(bindArgument(pair, param, site, withPair)).toMatchObject({
    expression: "param_1",
    value: null,
  });
  expect(bindArgument(pair, second, site, withPair).value).toBe("0x1b");
});

it("does not coerce a register, a narrow operand, or a lossy literal", () => {
  const observed = (operand: Operand) =>
    bindArgument(fn, param, site, {
      ...caller,
      operations: [{ ...op, inputs: [target, operand] }],
      values: { n: { ...caller.values.n, value: operand.constant } },
    });
  expect(observed({ ...literal, size: 8 })).toMatchObject({
    value: "0x1b",
    widthNote: expect.stringContaining("64-bit"),
  });
  for (const v of [
    { ...literal, size: 2 },
    { ...literal, size: 8, constant: "0x10000001b" },
    { ...literal, size: 8, constant: "0xffffffff" },
    { ...input, size: 8 },
    { ...literal, size: 16 },
  ]) {
    expect(observed(v).value).toBeUndefined();
  }
});

it("handles implicit zero, ambiguous repeated literal tokens and later assignments", () => {
  const zero = { ...literal, constant: "0x0" };
  const bound = bindArgument(fn, param, site, {
    ...caller,
    line_map: [...caller.line_map, caller.line_map[1]],
    operations: [{ ...op, inputs: [target, zero] }],
    values: {},
  });
  expect(bound.value).toBe("0x0");
  expect(bound.token).toBeUndefined();
  const later = { ...input, id: "out", parameter_index: null };
  const changed = {
    ...fn,
    operations: [...fn.operations, { ...op, output: later }],
  };
  expect(declarationValue(changed, declaration)).toBe("in");
  expect(parameterFor(changed, input)).toEqual(param);
  expect(parameterFor(changed, undefined, declaration)).toEqual(param);
  expect(
    parameterFor(changed, later, { ...declaration, role: "write" }),
  ).toBeUndefined();
  const old = { ...fn, parameters: [{ ...param, symbol_id: undefined }] };
  expect(declarationValue(old, declaration)).toBe("in");
  const local = {
    ...changed,
    parameters: [],
    values: {},
    line_map: [
      declaration,
      { ...declaration, role: "read" as const, value_id: "out" },
    ],
  };
  expect(declarationValue(local, declaration)).toBeUndefined();
  const selected = caller.line_map[1];
  expect(
    isRelated({ ...selected, line: 4 }, { valueId: "n", token: selected }),
  ).toBe(false);
});
