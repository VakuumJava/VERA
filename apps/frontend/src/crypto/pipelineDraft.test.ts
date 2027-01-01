import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { Pipeline } from "../lib/types";
import {
  PipelineDraft,
  LatestRequest,
  emptyPipeline,
  type DraftRecord,
} from "./pipelineDraft";
import { pipelineProblem, parsedTable } from "./pipelineValidation";

const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
  };
};
function server() {
  let record: DraftRecord = { revision: 0, pipeline: null };
  return {
    load: vi.fn(async () => structuredClone(record)),
    save: vi.fn(async (pipeline: Pipeline, revision: number) => {
      if (record.revision !== revision) throw new ApiError("Conflict", 409);
      record = { revision: revision + 1, pipeline: structuredClone(pipeline) };
      return structuredClone(record);
    }),
    external(pipeline: Pipeline) {
      record = { pipeline, revision: record.revision + 1 };
    },
    read: () => record,
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe("project draft persistence", () => {
  it("autosaves after the component unsubscribes and restores after restart", async () => {
    const io = server(),
      backup = memory(),
      draft = new PipelineDraft("project-a", io, backup);
    await draft.load();
    const stop = draft.subscribe(() => {});
    draft.update({ ...emptyPipeline(), data: "41" });
    stop();
    await vi.advanceTimersByTimeAsync(700);
    expect(io.read().pipeline?.data).toBe("41");
    expect(draft.getSnapshot().status).toBe("saved");
    const restarted = new PipelineDraft("project-a", io, backup);
    await restarted.load();
    expect(restarted.getSnapshot().pipeline.data).toBe("41");
  });
  it("keeps a local pending edit through a crash before debounce", async () => {
    const io = server(),
      backup = memory(),
      first = new PipelineDraft("a", io, backup);
    await first.load();
    first.update({ ...emptyPipeline(), data: "a", table_text: ["invalid"] });
    // A new controller simulates process loss: the journal is the only shared state.
    const restarted = new PipelineDraft("a", io, backup);
    await restarted.load();
    await restarted.save();
    expect(io.read().pipeline?.data).toBe("a");
  });
  it("never lets an old save erase edits made while it was in flight", async () => {
    let resolve!: (r: DraftRecord) => void;
    const io = server();
    const transport = {
      ...io,
      save: vi.fn(
        () =>
          new Promise<DraftRecord>((r) => {
            resolve = r;
          }),
      ),
    };
    const draft = new PipelineDraft("a", transport, memory());
    await draft.load();
    draft.update({ ...emptyPipeline(), data: "11" });
    const pending = draft.save();
    draft.update({ ...emptyPipeline(), data: "22" });
    resolve({ revision: 1, pipeline: { ...emptyPipeline(), data: "11" } });
    await pending;
    expect(draft.getSnapshot().pipeline.data).toBe("22");
    expect(draft.getSnapshot().status).toBe("dirty");
    expect(draft.getSnapshot().revision).toBe(1);
  });
  it("retains a conflicting local draft until the user chooses a resolution", async () => {
    const io = server(),
      draft = new PipelineDraft("a", io, memory());
    await draft.load();
    draft.update({ ...emptyPipeline(), data: "aa" });
    io.external({ ...emptyPipeline(), data: "bb" });
    await draft.save();
    expect(draft.getSnapshot().status).toBe("conflict");
    draft.update({ ...emptyPipeline(), data: "cc" });
    await vi.advanceTimersByTimeAsync(700);
    expect(io.read().pipeline?.data).toBe("bb");
    expect(draft.getSnapshot().pipeline.data).toBe("cc");
    await draft.keepLocal();
    expect(io.read().pipeline?.data).toBe("cc");
    io.external({ ...emptyPipeline(), data: "dd" });
    await draft.load(true);
    expect(draft.getSnapshot().pipeline.data).toBe("dd");
  });
  it("isolates projects and preserves invalid table text without verifying it", async () => {
    const backup = memory(),
      a = new PipelineDraft("a", server(), backup),
      b = new PipelineDraft("b", server(), backup);
    await Promise.all([a.load(), b.load()]);
    a.update({
      ...emptyPipeline(),
      operations: [{ op: "permutation", value: 0, table: [0] }],
      table_text: ["oops"],
      data: "ff",
    });
    expect(b.getSnapshot().pipeline.data).toBe("");
    expect(pipelineProblem(a.getSnapshot().pipeline)).toContain(
      "complete table",
    );
    expect(parsedTable("oops")).toBeNull();
  });
  it("does not discard dirty work if reconnect follows a committed but unacknowledged save", async () => {
    const io = server(),
      backup = memory();
    let first = true;
    const draft = new PipelineDraft(
      "a",
      {
        ...io,
        save: async (p, r) => {
          const saved = await io.save(p, r);
          if (first) {
            first = false;
            throw new Error("Disconnected");
          }
          return saved;
        },
      },
      backup,
    );
    await draft.load();
    draft.update({ ...emptyPipeline(), data: "aa" });
    await draft.save();
    expect(draft.getSnapshot().status).toBe("error");
    await draft.load();
    expect(draft.getSnapshot().status).toBe("saved");
    expect(draft.getSnapshot().revision).toBe(1);
  });
});
it("ignores old verification completions, including after cancellation", () => {
  const latest = new LatestRequest(),
    old = latest.begin(),
    current = latest.begin();
  expect(old.signal.aborted).toBe(true);
  expect(latest.accepts(old)).toBe(false);
  expect(latest.accepts(current)).toBe(true);
  latest.cancel();
  expect(latest.accepts(current)).toBe(false);
});
it("validates byte pairs and bijections before verification", () => {
  const p: Pipeline = {
    ...emptyPipeline(),
    operations: [{ op: "xor", value: 83, table: [] }],
  };
  for (const data of ["0", "0 0", "zz", "ff\u00a000"])
    expect(pipelineProblem({ ...p, data })).not.toBeNull();
  expect(pipelineProblem({ ...p, data: "00 ff\n41" })).toBeNull();
  expect(
    pipelineProblem({
      ...p,
      data: "0001",
      operations: [{ op: "permutation", value: 0, table: [0, 0] }],
    }),
  ).toContain("exactly once");
});

it("flushes pending edits before export and refuses unresolved conflicts", async () => {
  const io = server(),
    draft = new PipelineDraft("export", io, memory());
  await draft.load();
  draft.update({ ...emptyPipeline(), data: "12" });
  await draft.flush();
  expect(io.read().pipeline?.data).toBe("12");
  io.external({ ...emptyPipeline(), data: "34" });
  draft.update({ ...emptyPipeline(), data: "56" });
  await expect(draft.flush()).rejects.toThrow("Conflict");
  expect(io.read().pipeline?.data).toBe("34");
});
