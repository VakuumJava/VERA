import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));
import { fileName, readDropped } from "./dropped";

afterEach(() => invoke.mockReset());

describe("dropped files", () => {
  it("takes the name from either kind of path", () => {
    expect(fileName("/home/a b/проба.bin")).toBe("проба.bin");
    expect(fileName("C:\\Users\\a\\x.exe")).toBe("x.exe");
  });

  it("keeps the bytes and the name", async () => {
    invoke.mockResolvedValue(new Uint8Array([0x7f, 0x45, 0]).buffer);
    const [file] = await readDropped(["/tmp/a.elf"]);
    expect(invoke).toHaveBeenCalledWith("read_dropped", { path: "/tmp/a.elf" });
    expect(file.name).toBe("a.elf");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([
      0x7f, 0x45, 0,
    ]);
  });

  it("names the file that could not be read", async () => {
    invoke.mockRejectedValue("Only files can be imported, not folders.");
    await expect(readDropped(["/tmp/folder"])).rejects.toThrow(
      "folder: Only files can be imported, not folders.",
    );
  });
});
