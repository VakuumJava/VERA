import { beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => {
  const rows = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value),
    removeItem: (key: string) => rows.delete(key),
  });
  return rows;
});
import { actionOf, keyFor, keyName, useKeymap } from "../lib/keymap";
import { patchedBytes, pastedBytes } from "../edits/patches";
import { useNames } from "../code/reader";
import { useRecent } from "../workspace/recent";
import { formatSignature } from "../edits/signature";
import { useWorkspace } from "../lib/store";
import { useUndo } from "../edits/undo";

beforeEach(() => {
  kept.clear();
  useWorkspace.setState({ binaryId: "one", notice: null });
  useUndo.setState({ binaryId: null, past: [], future: [], busy: false });
  useKeymap.getState().reset();
});

describe("undo", () => {
  const log: string[] = [];
  const step = (name: string) => ({
    label: name,
    undo: () => log.push(`-${name}`),
    redo: () => log.push(`+${name}`),
  });
  beforeEach(() => {
    log.length = 0;
  });

  it("travels both ways and drops the future after a new change", async () => {
    const undo = useUndo.getState();
    undo.push(step("a"));
    undo.push(step("b"));
    await undo.undo();
    await undo.undo();
    await undo.redo();
    expect(log).toEqual(["-b", "-a", "+a"]);
    undo.push(step("c"));
    expect(useUndo.getState().future).toEqual([]);
    expect(useUndo.getState().past.map((s) => s.label)).toEqual(["a", "c"]);
  });
  it("carries out a redo pressed while the undo still runs", async () => {
    let finish = () => {};
    useUndo.getState().push({
      ...step("a"),
      undo: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    const undone = useUndo.getState().undo();
    const redone = useUndo.getState().redo();
    await vi.waitFor(() => expect(useUndo.getState().busy).toBe(true));
    expect(log).toEqual([]);
    finish();
    await Promise.all([undone, redone]);
    expect(log).toEqual(["+a"]);
    expect(useUndo.getState().past).toHaveLength(1);
    expect(useUndo.getState().future).toEqual([]);
  });
  it("keeps a running step out of the history of the next file", async () => {
    let finish = () => {};
    useUndo.getState().push({
      ...step("a"),
      undo: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    const undone = useUndo.getState().undo();
    await vi.waitFor(() => expect(useUndo.getState().busy).toBe(true));
    useWorkspace.setState({ binaryId: "two" });
    useUndo.getState().push(step("b"));
    finish();
    await undone;
    expect(useUndo.getState().past.map((s) => s.label)).toEqual(["b"]);
    expect(useUndo.getState().future).toEqual([]);
  });
  it("keeps a step that failed and says why", async () => {
    useUndo.getState().push({
      label: "patch",
      undo: () => Promise.reject(new Error("Service is offline")),
      redo: () => undefined,
    });
    await useUndo.getState().undo();
    expect(useUndo.getState().past).toHaveLength(1);
    expect(useWorkspace.getState().notice).toBe("Service is offline");
  });
  it("never applies one file's history to another", async () => {
    useUndo.getState().push(step("a"));
    useWorkspace.setState({ binaryId: "two" });
    await useUndo.getState().undo();
    expect(log).toEqual([]);
    useUndo.getState().push(step("b"));
    expect(useUndo.getState().past.map((s) => s.label)).toEqual(["b"]);
  });
});

describe("keymap", () => {
  const keys = () => useKeymap.getState().custom;
  it("trades keys, so no command is lost", () => {
    expect(useKeymap.getState().assign("rename", "X")).toBeNull();
    expect(actionOf(keys(), "x")).toBe("rename");
    expect(keyFor(keys(), "references")).toBe("n");
    useKeymap.getState().reset("rename");
    expect(keys()).toEqual({});
  });
  it("refuses keys with a fixed meaning and leaves the map alone", () => {
    for (const key of ["1", "?", "Escape", "Enter", "ArrowUp", "Home"])
      expect(useKeymap.getState().assign("rename", key)).toContain("already");
    expect(keys()).toEqual({});
    expect(useKeymap.getState().assign("graph", "F2")).toBeNull();
    expect(keyName(keyFor(keys(), "graph"))).toBe("F2");
    expect(keyName(" ")).toBe("Space");
  });
});

describe("patched bytes", () => {
  it("maps runs to offsets", () => {
    const run = {
      offset: "0x10" as const,
      address: null,
      section: null,
      length: 2,
      original: "0102",
      bytes: "90ff",
    };
    expect([...patchedBytes([run])]).toEqual([
      [16, 0x90],
      [17, 0xff],
    ]);
  });
  it("reads hex from common sources and nothing else", () => {
    for (const text of [
      "48 8b 05",
      "488b05",
      "0x48, 0x8b, 0x05",
      "\\x48\\x8b\\x05",
      "{ 48 8B\n05 }",
    ])
      expect([...pastedBytes(text)!]).toEqual([0x48, 0x8b, 5]);
    for (const text of ["", "4", "48 8", "hello", "48 ??"])
      expect(pastedBytes(text)).toBeNull();
  });
});

describe("signature text", () => {
  const signature = {
    address: "0x401000" as const,
    bytes: "e811223344c3",
    mask: "x????x",
  };
  it("keeps open bytes open in every format", () => {
    expect(formatSignature(signature, "ida")).toBe("E8 ?? ?? ?? ?? C3");
    expect(formatSignature(signature, "mask")).toBe(
      '"\\xe8\\x00\\x00\\x00\\x00\\xc3"\n"x????x"',
    );
    const rule = formatSignature(signature, "yara", "3way::merge");
    expect(rule).toContain("rule _3way__merge\n{");
    expect(rule).toContain("E8 ?? ?? ?? ?? C3");
  });
});

describe("kept per file", () => {
  it("lists recent functions once, newest first, within the limit", () => {
    const { visit } = useRecent.getState();
    for (let i = 0; i < 15; i++) visit("one", `0x${i.toString(16)}`);
    visit("one", "0x5");
    visit("two", "0x99");
    const { files } = useRecent.getState();
    expect(files.one).toHaveLength(12);
    expect(files.one.slice(0, 2)).toEqual(["0x5", "0xe"]);
    expect(files.two).toEqual(["0x99"]);
  });
  it("replaces one file's variable names with the service's", () => {
    const key = (id: string, text: string) =>
      JSON.stringify([id, "0x1000", "s1", text]);
    useNames.setState({
      names: { [key("one", "v1")]: "old", [key("two", "v1")]: "other" },
      stored: {},
    });
    useNames
      .getState()
      .adopt("one", { [JSON.stringify(["0x1000", "s1", "v2"])]: "size" });
    expect(useNames.getState().names).toEqual({
      [key("two", "v1")]: "other",
      [key("one", "v2")]: "size",
    });
    expect(useNames.getState().stored.one).toBe(true);
  });
});
