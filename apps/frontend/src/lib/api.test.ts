import { describe, it, expect } from "vitest";
import { canonicalAddress, bytes } from "./api";

describe("64-bit address navigation", () => {
  it("retains addresses beyond JavaScript integer precision", () => {
    expect(canonicalAddress("0xffffffffffffffff")).toBe("0xffffffffffffffff");
    expect(canonicalAddress("FFFFFFFFFFFFFFF1")).toBe("0xfffffffffffffff1");
    expect(canonicalAddress("0x00001000")).toBe("0x1000");
  });
  it("rejects malformed and oversized addresses", () => {
    for (const value of ["-1", "0x", "1.5", "10000000000000000", "hello"])
      expect(canonicalAddress(value)).toBeNull();
  });
  it("formats file sizes with binary units", () =>
    expect(bytes(1024)).toBe("1.0 KiB"));
});
