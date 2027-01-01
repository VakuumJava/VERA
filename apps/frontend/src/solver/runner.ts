import { useEffect, useRef, useState } from "react";
import { api, responseFor } from "../lib/api";
import type { Draft, Language } from "../lib/solver";

export interface Runtime {
  language: Language;
  ready: boolean;
  reason: string | null;
  version: string | null;
}
export interface Catalog {
  runtimes: Runtime[];
  limits: {
    run_seconds: number;
    compile_seconds: number;
    input_bytes: number;
    output_bytes: number;
  };
}
export interface Document extends Draft {
  id: number;
  rev: number;
  dirty: boolean;
  savedSource: string;
}

export function standardInput(file: Pick<Draft, "key" | "stdin">) {
  return file.key === undefined
    ? file.stdin
    : file.stdin.trim() + "\n" + file.key.trim() + "\n";
}

// A comment edit or reopening a saved map must not make empty input runnable.
// Recognize only the generated length check, hex reader and literal tuple.
function mapInputSize(source: string) {
  const compact = source.replace(/#[^\n]*/g, "").replace(/[ \t\r]/g, "");
  const lines = compact.split("\n");
  const reader = "bytes.fromhex(sys.stdin.read())";
  const readsInput =
    lines.includes("data=" + reader) ||
    lines.includes("print(restore(" + reader + ").hex())");
  if (!readsInput || !lines.includes("iflen(data)!=len(ORDER):")) return null;
  const tuple = /^ORDER=\(([\d,\n]+)\)$/m.exec(compact)?.[1];
  if (!tuple?.includes(",") || compact.match(/^ORDER=/gm)?.length !== 1)
    return null;
  const items = tuple.replace(/\n/g, "").replace(/,$/, "").split(",");
  if (
    items.length > 256 ||
    !items.every((s) => /^\d{1,3}$/.test(s) && Number(s) < items.length) ||
    new Set(items.map(Number)).size !== items.length
  )
    return null;
  return items.length;
}

export function checkReferenceInput({
  referenceInput,
  language,
  source,
  stdin,
}: Pick<Draft, "language" | "referenceInput" | "source" | "stdin">) {
  if (
    language !== "python" ||
    (!referenceInput &&
      !source.trimStart().startsWith("# VERA REIT | byte permutation,"))
  )
    return null;
  const bytes =
    source === referenceInput?.source
      ? referenceInput.bytes
      : mapInputSize(source);
  if (!bytes) return null;
  const name = referenceInput?.name;
  // Match bytes.fromhex on stdin. Only ASCII whitespace between whole pairs
  // is accepted, and the converter's optional 0x prefix is not valid here.
  const rest = stdin.replace(/[0-9a-f]{2}/gi, "");
  const count = /[^ \t\n\r\f\v]/.test(rest)
    ? null
    : (stdin.length - rest.length) / 2;
  const issue =
    count === bytes
      ? null
      : count === null
        ? "Use hex pairs like 00 ff, without 0x."
        : `Enter ${bytes} ${bytes === 1 ? "byte" : "bytes"} in hex${name ? " for " + name : ""}.`;
  return { bytes, count, issue };
}

type Phase = "compile" | "run";
type RunEvent =
  | { type: "stage"; phase: Phase }
  | { type: "output"; channel: "stdout" | "stderr"; text: string }
  | {
      type: "done";
      status:
        | "ok"
        | "stopped"
        | "error"
        | "timeout"
        | "output_limit"
        | "unavailable";
      elapsed_ms: number;
      exit_code: number | null;
      message: string;
      phase: Phase | null;
    };

export interface ConsoleLog {
  rev: number;
  phase: Phase | null;
  stdout: string;
  stderr: string;
  result?: Extract<RunEvent, { type: "done" }>;
}
export function parseEvents(lines: string, log: ConsoleLog): ConsoleLog {
  const next = { ...log };
  for (const line of lines.split("\n")) {
    if (!line.trim()) continue;
    const e: RunEvent = JSON.parse(line);
    if (e.type === "stage") next.phase = e.phase;
    else if (e.type === "output") next[e.channel] += e.text;
    else if (e.type === "done") next.result = e;
  }
  return next;
}

export function diagnostic(text: string) {
  const match = text.match(
    /(?:solver\.(?:c|cpp|rs|js|lua)|Main\.java):(\d+)(?::(\d+))?|solver\.py", line (\d+)/i,
  );
  return match
    ? { line: Number(match[1] || match[3]), column: Number(match[2] || 1) }
    : null;
}

async function readStream(response: Response, append: (lines: string) => void) {
  if (!response.body?.getReader) {
    append(await response.text());
    return;
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const end = buffer.lastIndexOf("\n");
      if (end >= 0) {
        append(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) append(buffer);
  } finally {
    reader.releaseLock();
  }
}

export function useRunner() {
  const current = useRef<{
    fileId: number;
    id: string;
    controller: AbortController;
    stopping: boolean;
  } | null>(null);
  const [busy, setBusy] = useState<number | null>(null),
    [stopping, setStopping] = useState(false);
  const [logs, setLogs] = useState<Record<number, ConsoleLog>>({});
  const clear = (id: number) =>
    setLogs((existing) => {
      const next = { ...existing };
      delete next[id];
      return next;
    });
  async function run(file: Document) {
    if (current.current) return;
    const job = {
      fileId: file.id,
      id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join(""),
      controller: new AbortController(),
      stopping: false,
    };
    current.current = job;
    const started = performance.now();
    let log: ConsoleLog = {
      rev: file.rev,
      phase: null,
      stdout: "",
      stderr: "",
    };
    const update = (snapshot: ConsoleLog) => {
      log = snapshot;
      if (current.current === job)
        setLogs((previous) => ({ ...previous, [file.id]: snapshot }));
    };
    setBusy(file.id);
    setStopping(false);
    update(log);
    try {
      const stdin = standardInput(file);
      const response = await responseFor("/solver/run", {
        method: "POST",
        signal: job.controller.signal,
        body: JSON.stringify({
          id: job.id,
          language: file.language,
          source: file.source,
          stdin,
        }),
      });
      await readStream(response, (chunk) => update(parseEvents(chunk, log)));
      if (!log.result)
        throw new Error(
          "The execution stream closed before a result was received.",
        );
    } catch (error) {
      update({
        ...log,
        result: {
          type: "done",
          phase: log.phase,
          exit_code: null,
          elapsed_ms: Math.round(performance.now() - started),
          status: job.stopping ? "stopped" : "error",
          message: job.stopping ? "Stopped by user." : (error as Error).message,
        },
      });
    } finally {
      if (current.current === job) {
        current.current = null;
        setBusy(null);
        setStopping(false);
      }
    }
  }
  async function stop() {
    const job = current.current;
    if (!job || job.stopping) return;
    job.stopping = true;
    setStopping(true);
    const timeout = window.setTimeout(() => job.controller.abort(), 1500);
    try {
      const result = await api<{ stopped: boolean }>(`/solver/${job.id}/stop`, {
        method: "POST",
      });
      if (!result.stopped && current.current === job) job.controller.abort();
    } catch {
      job.controller.abort();
    } finally {
      clearTimeout(timeout);
    }
  }
  useEffect(
    () => () => {
      const job = current.current;
      if (job) {
        job.controller.abort();
        current.current = null;
      }
    },
    [],
  );
  return { run, stop, busy, stopping, clear, logs };
}
