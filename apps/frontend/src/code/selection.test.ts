import { describe, expect, it, vi } from "vitest";
import type { FunctionDetail, FunctionInfo } from "../lib/types";

vi.hoisted(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
});
import {
  commentAddress,
  neighbourFunction,
  referenceTarget,
  renamedSymbols,
  renameTarget,
} from "./selection";
import { keyOf } from "../lib/shortcuts";

const info = (address: string, name: string, over = {}) =>
  ({
    address,
    name,
    external: false,
    size: 8,
    source: "test",
    ...over,
  }) as FunctionInfo;
const variable = (symbol_id: string, text: string) => ({
  kind: "variable",
  symbol_id,
  text,
});
const fn = {
  line_map: [variable("s1", "v4"), variable("s2", "key")],
  ...info("0x1000", "main"),
  instructions: [{ address: "0x1000" }, { address: "0x1004" }],
  operations: [
    { id: "call", callee: info("0x2000", "helper") },
    { id: "import", callee: info("0x3000", "puts", { external: true }) },
    { id: "add" },
  ],
  xrefs: [
    {
      from: "0x1004",
      to: "0x1008",
      type: "FALL_THROUGH",
      direction: "outgoing",
    },
    { from: "0x1004", to: "0x4000", type: "DATA", direction: "outgoing" },
  ],
} as unknown as FunctionDetail;
const at = (over = {}) => ({
  binaryId: "b",
  address: null,
  selectedOp: null,
  inspection: null,
  ...over,
});

describe("selection targets", () => {
  it("looks up a call, then data, then the function", () => {
    expect(referenceTarget(fn, at({ selectedOp: "call" }))).toBe("0x2000");
    expect(referenceTarget(fn, at({ address: "0x1004" }))).toBe("0x4000");
    expect(referenceTarget(fn, at({ address: "0x1000" }))).toBe("0x1000");
    expect(referenceTarget(fn, at({ selectedOp: "add" }))).toBe("0x1000");
  });
  it("renames a variable before a function and never an import", () => {
    const token = variable("s1", "v4");
    expect(renameTarget(fn, at({ inspection: { token } }), {})).toMatchObject({
      kind: "variable",
      name: "v4",
      original: "v4",
      taken: ["key"],
    });
    expect(renameTarget(fn, at({ selectedOp: "call" }), {})).toEqual({
      kind: "rename",
      address: "0x2000",
      name: "helper",
    });
    expect(renameTarget(fn, at({ selectedOp: "import" }), {})).toMatchObject({
      address: "0x1000",
    });
    expect(
      renameTarget(fn, at(), {}, [info("0x1000", "entry_alias")]),
    ).toMatchObject({ name: "entry_alias" });
  });
  it("comments on an instruction only inside the function", () => {
    expect(commentAddress(fn, "0x1004")).toBe("0x1004");
    expect(commentAddress(fn, "0x9999")).toBe("0x1000");
  });
  it("walks functions by address and wraps", () => {
    const rows = [
      info("0x20", "b"),
      info("0xffffffff80000000", "far"),
      info("0x3", "a"),
      info("0x10", "import", { external: true }),
    ];
    expect(neighbourFunction(rows, "0x3", 1)?.name).toBe("b");
    expect(neighbourFunction(rows, "0x20", 1)?.name).toBe("far");
    expect(neighbourFunction(rows, "0x3", -1)?.name).toBe("far");
    expect(neighbourFunction(rows, null, 1)?.name).toBe("a");
    expect(neighbourFunction([], null, 1)).toBeUndefined();
  });
  it("lists only renamed symbols", () => {
    expect([
      ...renamedSymbols([
        info("0x1", "decode", { original_name: "sub_1" }),
        info("0x2", "sub_2", { original_name: "sub_2" }),
      ]),
    ]).toEqual([["sub_1", "decode"]]);
  });
});

it("reads shortcut letters from any keyboard layout", () => {
  expect(keyOf({ key: "т", code: "KeyN" })).toBe("n");
  expect(keyOf({ key: "ж", code: "Semicolon" })).toBe(";");
  // A Dvorak or AZERTY layout already produces the Latin letter.
  expect(keyOf({ key: "a", code: "KeyQ" })).toBe("a");
  expect(keyOf({ key: "K", code: "KeyK" })).toBe("k");
  expect(keyOf({ key: "Escape", code: "Escape" })).toBe("Escape");
});
