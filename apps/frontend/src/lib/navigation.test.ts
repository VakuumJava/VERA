import { beforeEach, expect, it, vi } from "vitest";
import type { BinaryInfo } from "./types";

vi.hoisted(() => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
});
import { useWorkspace } from "./store";
import {
  finishPendingFunction,
  hasListings,
  indexing,
  openFunction,
  rebaseAddress,
} from "./navigation";

const file: BinaryInfo = {
  id: "a",
  project_id: "project",
  name: "sample",
  sha256: "0".repeat(64),
  size: 4096,
  error: null,
  status: "analyzing",
  metadata: {
    original_imagebase: "0x0",
    imagebase: "0x0",
    entrypoint: "0x1000",
    format: "ELF",
    architecture: "X86_64",
    bits: 64,
    endianness: "little",
    sections: [
      {
        name: ".text",
        mapped: true,
        address: "0x1000",
        rva: "0x1000",
        offset: "0x100",
        file_size: 0x400,
        size: 0x480,
        entropy: 0,
        flags: "EXEC",
        unusual: false,
      },
    ],
    entropy: 0,
    imports: [],
    exports: [],
    functions: [],
    strings: [],
    strings_truncated: false,
    debug_symbols: false,
    protections: {},
    entropy_map: [],
    source: "test",
    detection: null,
  },
};
const ready: BinaryInfo = {
  ...file,
  status: "ready",
  metadata: { ...file.metadata!, imagebase: "0x100000" },
};
const state = useWorkspace.getState;
beforeEach(() => {
  state().selectBinary(file.id);
});

it("gates legacy projects and opens completed functions after a partial pass", () => {
  const legacy = { ...ready, needs_preparation: true };
  expect(indexing(legacy)).toBe(true);
  expect(hasListings(legacy)).toBe(false);
  expect(hasListings({ ...file, status: "cancelled" })).toBe(false);
  const partial = {
    ...ready,
    status: "partial",
    preparation: { total: 2, prepared: 1, failed: 1, external: 0, lines: 6 },
  };
  expect(hasListings(partial)).toBe(true);
  openFunction(partial, "0x101000", "main");
  expect(state().functionAddress).toBe("0x101000");
});

it("keeps 64-bit addresses precise and rejects out-of-range rebasing", () => {
  expect(rebaseAddress("0x1209", "0x0", "0xffff800000000000")).toBe(
    "0xffff800000001209",
  );
  expect(rebaseAddress("0xffff800000001209", "0xffff800000000000", "0x0")).toBe(
    "0x1209",
  );
  expect(rebaseAddress("0x0", "0x100", "0x2000")).toBeNull();
  expect(rebaseAddress("0x1", "0x0", "0xffffffffffffffff")).toBeNull();
  expect(rebaseAddress("0x101209", null, "0x100000")).toBe("0x101209");
});

it("opens just the last pending symbol and saves only its analysis address", () => {
  openFunction(file, "0x1000", "first", "0x0");
  openFunction(file, "0x1209", "last", "0x0");
  finishPendingFunction(file);
  finishPendingFunction({ ...ready, id: "another" });
  expect(state().functionAddress).toBeNull();
  expect(state().pendingFunction?.label).toBe("last");
  finishPendingFunction(ready);
  expect(state().pendingFunction).toBeNull();
  expect(state().functionAddress).toBe("0x101209");
  expect(state().history).toEqual(["0x101209"]);
});

it("does not jump after cancelling, switching files or navigating away", () => {
  for (const cancel of [
    () => state().set({ pendingFunction: null }),
    () => state().selectBinary("b"),
    () => state().set({ view: "pad" }),
    () => state().showPane("hex", { offset: "0x20" }),
    () => state().set({ projectId: "another" }),
  ]) {
    state().selectBinary(file.id);
    openFunction(file, "0x1209", "example", "0x0");
    cancel();
    finishPendingFunction(ready);
    expect(state().pendingFunction).toBeNull();
    expect(state().functionAddress).toBeNull();
  }
});

it("falls back to file-backed bytes when indexing stops without a decompiler", () => {
  openFunction(file, "0x1209", "example", "0x0");
  finishPendingFunction({ ...file, status: "partial" });
  expect(state().functionAddress).toBeNull();
  expect(state().pendingFunction).toBeNull();
  expect(state().address).toBe("0x1209");
  expect(state().paneRequest?.pane).toBe("hex");
  state().selectBinary(file.id);
  openFunction({ ...file, status: "cancelled" }, "0x1400", "outside", "0x0");
  expect(state().paneRequest).toBeNull();
  expect(state().notice).toMatch(/No indexed function/);
});
it("preserves the selected call and variable when navigating from a restored function", () => {
  state().set({ functionAddress: "0x2000", callSite: "0x1422", mode: "READ" });
  state().inspect(
    { valueId: "entry", calculator: "evaluate" },
    "0x200d",
    "op2",
  );
  state().navigate("0x1400", {
    address: "0x1422",
    selectedOp: "call2",
    line: 11,
    inspection: { valueId: "literal" },
  });
  expect(state().history).toEqual(["0x2000", "0x1400"]);
  state().back();
  expect(state().callSite).toBe("0x1422");
  expect(state().inspection?.valueId).toBe("entry");
  expect(state().inspection?.calculator).toBeUndefined();
  expect(state().selectedOp).toBe("op2");
  state().forward();
  expect(state().address).toBe("0x1422");
  expect(state().inspection?.valueId).toBe("literal");
  state().back();
  state().navigate("0x3000");
  expect(state().history).toEqual(["0x2000", "0x3000"]);
  state().selectBinary("next");
  expect(state().positions).toEqual([]);
  expect(state().callSite).toBeNull();
});
