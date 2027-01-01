import { api, ApiError } from "../lib/api";
import type { Pipeline } from "../lib/types";
import { reason } from "../lib/notice";

export const emptyPipeline = (): Pipeline => ({
  operations: [],
  data: "",
  language: "python",
  origin: null,
  table_text: [],
});
export function normalizePipeline(p: Pipeline): Pipeline {
  return {
    ...p,
    origin: p.origin ?? null,
    table_text: p.operations.map(
      (op, i) => p.table_text?.[i] ?? op.table.join(", "),
    ),
  };
}
export interface DraftRecord {
  revision: number;
  pipeline: Pipeline | null;
}
type Snapshot = {
  pipeline: Pipeline;
  revision: number;
  ready: boolean;
  status: "loading" | "saved" | "dirty" | "saving" | "error" | "conflict";
  error: string | null;
  backupError: string | null;
};
type Transport = {
  load(): Promise<DraftRecord>;
  save(pipeline: Pipeline, revision: number): Promise<DraftRecord>;
};
type Backup = Pick<Storage, "getItem" | "setItem">;
function identity(p: Pipeline) {
  const n = normalizePipeline(p),
    o = n.origin;
  return JSON.stringify([
    n.operations.map((s) => [s.op, s.value, s.table]),
    n.data,
    n.language,
    n.table_text,
    o
      ? [
          o.kind,
          o.binary_sha256,
          o.binary_name,
          o.function_address,
          o.function_name,
          o.operation_id,
        ]
      : null,
  ]);
}
const same = (a: Pipeline, b: Pipeline) => identity(a) === identity(b);
function restorable(p: Pipeline): boolean {
  return (
    typeof p.data === "string" &&
    ["python", "c", "rust"].includes(p.language) &&
    Array.isArray(p.operations) &&
    p.operations.length <= 64 &&
    p.operations.every(
      (s) =>
        s &&
        typeof s.op === "string" &&
        Number.isFinite(s.value) &&
        Array.isArray(s.table) &&
        s.table.every(Number.isSafeInteger),
    ) &&
    (p.table_text === undefined ||
      (Array.isArray(p.table_text) &&
        p.table_text.every((t) => typeof t === "string")))
  );
}

/** Owns saves independently of React mounts. No analysis results are persisted. */
export class PipelineDraft {
  private state: Snapshot;
  private listeners = new Set<() => void>();
  private dirty = false;
  private generation = 0;
  private loading: Promise<void> | null = null;
  private saving: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  constructor(
    private key: string,
    private transport: Transport,
    private backup: Backup,
  ) {
    this.state = {
      pipeline: emptyPipeline(),
      revision: 0,
      ready: false,
      status: "loading",
      error: null,
      backupError: null,
    };
    try {
      const raw = backup.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw);
        if (
          saved.version === 1 &&
          saved.pipeline &&
          restorable(saved.pipeline) &&
          Number.isSafeInteger(saved.revision) &&
          saved.revision >= 0
        ) {
          this.dirty = saved.dirty === true;
          this.state = {
            ...this.state,
            pipeline: normalizePipeline(saved.pipeline),
            revision: saved.revision,
          };
        }
      }
    } catch {
      this.state.backupError =
        "The local crash-recovery copy could not be read.";
    }
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    try {
      this.backup.setItem(
        this.key,
        JSON.stringify({
          version: 1,
          pipeline: this.state.pipeline,
          revision: this.state.revision,
          dirty: this.dirty,
        }),
      );
      this.state.backupError = null;
    } catch {
      this.state.backupError =
        "Local crash backup is unavailable. Keep this window open until the project save succeeds.";
    }
    this.listeners.forEach((fn) => fn());
  }
  start = () => {
    if (!this.started) {
      this.started = true;
      void this.load();
    }
  };
  async load(discard = false): Promise<void> {
    if (this.loading) return this.loading;
    if (this.saving) await this.saving;
    this.loading = (async () => {
      this.publish({ status: "loading", error: null });
      try {
        const server = await this.transport.load();
        const remote = normalizePipeline(server.pipeline ?? emptyPipeline());
        if (this.dirty && !discard && !same(remote, this.state.pipeline)) {
          if (server.revision !== this.state.revision) {
            this.publish({
              ready: true,
              status: "conflict",
              error: "The saved project changed. Your local draft is retained.",
            });
          } else {
            this.publish({ ready: true, status: "dirty" });
            this.schedule();
          }
        } else {
          this.dirty = false;
          this.generation++;
          this.publish({
            pipeline: remote,
            revision: server.revision,
            ready: true,
            status: "saved",
          });
        }
      } catch (e) {
        this.publish({ ready: true, status: "error", error: reason(e) });
      }
    })();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }
  update(pipeline: Pipeline) {
    this.dirty = true;
    this.generation++;
    const conflict = this.state.status === "conflict";
    this.publish({
      pipeline: normalizePipeline(pipeline),
      status: conflict ? "conflict" : "dirty",
      error: conflict ? this.state.error : null,
    });
    if (!conflict) this.schedule();
  }
  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.save();
    }, 650);
  }
  async save(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.saving) return this.saving;
    if (
      !this.dirty ||
      !this.state.ready ||
      ["loading", "conflict"].includes(this.state.status)
    )
      return;
    const generation = this.generation,
      pipeline = this.state.pipeline,
      revision = this.state.revision;
    this.saving = (async () => {
      this.publish({ status: "saving", error: null });
      try {
        const saved = await this.transport.save(pipeline, revision);
        this.dirty = generation !== this.generation;
        this.publish({
          revision: saved.revision,
          status: this.dirty ? "dirty" : "saved",
        });
        if (this.dirty) this.schedule();
      } catch (e) {
        this.publish({
          status:
            e instanceof ApiError && e.status === 409 ? "conflict" : "error",
          error: reason(e),
        });
      }
    })();
    try {
      await this.saving;
    } finally {
      this.saving = null;
    }
  }
  async flush() {
    if (!this.state.ready) await this.load();
    if (this.loading) await this.loading;
    for (let i = 0; i < 4; i++) {
      if (this.saving) await this.saving;
      if (["error", "conflict"].includes(this.state.status))
        throw new Error(
          this.state.error || "Resolve the draft before exporting.",
        );
      if (!this.dirty) return;
      await this.save();
    }
    if (this.dirty)
      throw new Error(
        "The draft is still changing. Finish editing before exporting.",
      );
  }
  async keepLocal() {
    if (this.loading || this.saving) return;
    this.publish({ status: "loading", error: null });
    try {
      const latest = await this.transport.load();
      this.dirty = true;
      this.publish({ revision: latest.revision, status: "dirty" });
      await this.save();
    } catch (e) {
      this.publish({ status: "error", error: reason(e) });
    }
  }
}
const drafts = new Map<string, PipelineDraft>();
export function projectDraft(projectId: string) {
  let draft = drafts.get(projectId);
  if (!draft) {
    const path = `/projects/${projectId}/pipeline-draft`;
    draft = new PipelineDraft(
      `vera-pipeline-draft:${projectId}`,
      {
        load: () => api<DraftRecord>(path),
        save: (pipeline, revision) =>
          api<DraftRecord>(path, {
            method: "PUT",
            body: JSON.stringify({ pipeline, expected_revision: revision }),
          }),
      },
      localStorage,
    );
    drafts.set(projectId, draft);
  }
  return draft;
}

/** Only the most recent request may publish, even if abort loses a race. */
export class LatestRequest {
  private controller: AbortController | null = null;
  cancel() {
    this.controller?.abort();
    this.controller = null;
  }
  begin() {
    this.cancel();
    this.controller = new AbortController();
    return this.controller;
  }
  accepts(controller: AbortController) {
    return this.controller === controller && !controller.signal.aborted;
  }
}

export async function flushProjectDraft(projectId: string) {
  await projectDraft(projectId).flush();
}
