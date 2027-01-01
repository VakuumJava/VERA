import { describe, expect, it } from "vitest";
import { hilbert } from "../space/hilbert";
import type { FunctionInfo, Section } from "../lib/types";
import {
  addressOf,
  exportBytes,
  functionAt,
  offsetOf,
  parseBytes,
  readings,
  textAt,
} from "./hexdata";

const section = (over: Partial<Section>): Section => ({
  name: ".text",
  address: "0x401000",
  offset: "0x1000",
  size: 0x200,
  file_size: 0x200,
  mapped: true,
  rva: "0x1000",
  entropy: 6,
  flags: "EXEC",
  unusual: false,
  ...over,
});
const sections = [
  section({}),
  section({
    name: ".high",
    address: "0xffffffff80001000",
    offset: "0x2000",
  }),
  section({
    name: ".comment",
    address: "0x0",
    offset: "0x3000",
    mapped: false,
  }),
];

describe("data readings", () => {
  const value = (rows: ReturnType<typeof readings>, type: string) =>
    rows.find((r) => r.type === type);
  it("follows byte order and sign", () => {
    const data = parseBytes("fffe000000000080");
    const little = readings(data, true, 64, sections),
      big = readings(data, false, 64, sections);
    expect(value(little, "u16")?.value).toBe(String(0xfeff));
    expect(value(big, "u16")?.value).toBe(String(0xfffe));
    expect(value(little, "i16")?.value).toBe("-257");
    expect(value(little, "i64")?.value).toBe(
      String(BigInt.asIntN(64, 0x800000000000feffn)),
    );
    expect(value(little, "binary")?.value).toBe("1111 1111");
  });
  it("omits widths that do not fit", () => {
    expect(readings(parseBytes("41"), true, 64, []).map((r) => r.type)).toEqual(
      ["binary", "u8", "i8"],
    );
    expect(readings(new Uint8Array(), true, 64, [])).toEqual([]);
  });
  it("links pointers only into mapped sections", () => {
    const inside = readings(parseBytes("1010400000000000"), true, 64, sections);
    expect(value(inside, "pointer")?.target).toBe("0x401010");
    const outside = readings(
      parseBytes("1000000000000000"),
      true,
      64,
      sections,
    );
    expect(value(outside, "pointer")?.target).toBeUndefined();
    const narrow = readings(parseBytes("10104000ffffffff"), true, 32, sections);
    expect(value(narrow, "pointer")).toMatchObject({
      bytes: 4,
      target: "0x401010",
    });
  });
  it("reads floats", () => {
    const rows = readings(parseBytes("0000803f"), true, 64, []);
    expect(value(rows, "f32")?.value).toBe("1");
  });
});

describe("file positions", () => {
  it("keeps 64-bit addresses exact in both directions", () => {
    expect(addressOf(sections, 0x2001)).toMatchObject({
      address: "0xffffffff80001001",
    });
    expect(offsetOf(sections, "0xffffffff80001001")).toBe(0x2001);
    expect(addressOf(sections, 0x3004)).toMatchObject({
      address: null,
      section: { name: ".comment" },
    });
    expect(addressOf(sections, 0x9000).section).toBeNull();
    expect(offsetOf(sections, "0x1")).toBeNull();
  });
  it("finds the containing function and ignores imports", () => {
    const rows = [
      { address: "0x401000", size: 16, external: true, name: "puts" },
      { address: "0x401000", size: 16, external: false, name: "main" },
    ].map((f) => ({ ...f, source: "test" }) as FunctionInfo);
    expect(functionAt(rows, "0x40100f")?.name).toBe("main");
    expect(functionAt(rows, "0x401010")).toBeUndefined();
  });
});

describe("export and text", () => {
  const data = parseBytes("48656c6c6f00ff");
  it("writes source literals", () => {
    expect(exportBytes(data, "hex")).toBe("48 65 6c 6c 6f 00 ff");
    expect(exportBytes(data, "c")).toContain("data[7]");
    expect(exportBytes(data, "python")).toContain("0x48, 0x65");
    expect(exportBytes(data, "text")).toBe("Hello··");
  });
  it("reports a printable run and its terminator", () => {
    expect(textAt(data)).toEqual({
      value: "Hello",
      terminated: true,
      clipped: false,
    });
    expect(textAt(parseBytes("414200"))).toBeNull();
  });
});

it("visits every Hilbert cell once with unit steps", () => {
  for (const order of [1, 2, 3, 4]) {
    const cells = Array.from({ length: 4 ** order }, (_, d) =>
      hilbert(order, d),
    );
    expect(new Set(cells.map(String)).size).toBe(4 ** order);
    for (let i = 1; i < cells.length; i++)
      expect(
        Math.abs(cells[i][0] - cells[i - 1][0]) +
          Math.abs(cells[i][1] - cells[i - 1][1]),
      ).toBe(1);
  }
});
