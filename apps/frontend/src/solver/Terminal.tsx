import { useEffect, useMemo, useRef, useState } from "react";
import {
  ListChecks,
  ArrowUpFromLine,
  Braces,
  Check,
  CircleAlert,
  Copy,
  CornerDownLeft,
  Eraser,
  LoaderCircle,
  SquareTerminal,
} from "lucide-react";
import type { Draft, Expected } from "../lib/solver";
import { Owl } from "../ui/Common";
import { copyText } from "../lib/clipboard";
import { ByteStrip } from "./hexText";
import { type ConsoleLog, diagnostic } from "./runner";
import { ExpectedOutput } from "./ExpectedOutput";
import { FormatInput } from "./FormatInput";
import { ReferenceBytes } from "./StandardInput";
import { compareOutput } from "./comparison";

/** What the program printed, and how it ended. */
export function Terminal({
  log,
  rev,
  busy,
  missingBytes,
  referenceInput,
  origin,
  clear,
  reuse,
  reveal,
  expected,
  compare,
}: {
  log?: ConsoleLog;
  rev: number;
  busy: boolean;
  missingBytes?: number;
  referenceInput?: Draft["referenceInput"];
  origin?: string;
  clear: () => void;
  expected?: Expected;
  compare: (v?: Expected) => void;
  reuse: (s: string, origin?: string) => void;
  reveal: (line: number, column: number) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const result = log?.result;
  const problem = log?.stderr && diagnostic(log.stderr);
  const stale = log && rev !== log.rev;
  const [comparing, editCheck] = useState(false);
  const fresh =
    result?.status === "ok" && !stale && !busy ? log?.stdout : undefined;
  const check = useMemo(
    () =>
      expected && fresh !== undefined ? compareOutput(fresh, expected) : null,
    [fresh, expected],
  );
  const status = busy
    ? log?.phase === "compile"
      ? "Compiling"
      : "Running"
    : result?.status === "ok"
      ? "Finished"
      : result?.status === "stopped"
        ? "Stopped"
        : result?.status === "timeout"
          ? "Timed out"
          : result?.status === "output_limit"
            ? "Output limit"
            : result?.status === "unavailable"
              ? "Unavailable"
              : log?.phase === "compile"
                ? "Compile error"
                : "Failed";
  useEffect(() => {
    if (area.current && follow)
      area.current.scrollTop = area.current.scrollHeight;
  }, [follow, log]);
  useEffect(() => {
    if (busy) setFollow(true);
  }, [busy]);
  return (
    <section className="solver-terminal" aria-label="Solver console">
      <header className="solver-pane-head">
        <SquareTerminal size={16} />
        <h2>Console</h2>
        <span className="spacer" />
        <button
          className="icon-button solver-compare"
          aria-label="Compare with expected output"
          title={
            check?.detail ??
            (expected ? "Edit expected output" : "Compare with expected output")
          }
          data-state={
            check
              ? check.equal
                ? "match"
                : "different"
              : expected
                ? "pinned"
                : undefined
          }
          onClick={() => editCheck(true)}
        >
          <ListChecks size={16} />
        </button>
        {log && (
          <>
            {!busy && log.stdout && (
              <FormatInput input={log.stdout} apply={reuse} fromOutput />
            )}
            <button
              className="icon-button"
              disabled={busy || !log.stdout}
              title="Use stdout as input"
              aria-label="Use stdout as input"
              onClick={() => reuse(log.stdout)}
            >
              <ArrowUpFromLine size={15} />
            </button>
            <button
              className="icon-button"
              disabled={!log.stdout && !log.stderr}
              title="Copy console"
              aria-label="Copy console"
              onClick={() =>
                void copyText(
                  [log.stdout, log.stderr].filter(Boolean).join("\n"),
                  "Console",
                )
              }
            >
              <Copy size={14} />
            </button>
            <button
              className="icon-button"
              disabled={busy}
              title="Clear console"
              aria-label="Clear console"
              onClick={clear}
            >
              <Eraser size={15} />
            </button>
          </>
        )}
      </header>
      {comparing && (
        <ExpectedOutput
          expected={expected}
          stdout={fresh}
          change={compare}
          close={() => editCheck(false)}
        />
      )}
      {log ? (
        <>
          <div
            className="solver-job-status"
            data-state={busy ? "busy" : result?.status}
            role="status"
          >
            {busy ? (
              <LoaderCircle className="spin" size={14} />
            ) : result?.status === "ok" ? (
              <Check size={14} />
            ) : (
              <CircleAlert size={14} />
            )}
            <strong>{status}</strong>
            {result && (
              <small>
                {result.exit_code !== null
                  ? "Exit " + result.exit_code + " · "
                  : ""}
                {result.elapsed_ms} ms
              </small>
            )}
            {stale && <span>Previous run</span>}
            {check && (
              <button
                className="solver-check"
                data-match={check.equal}
                title={check.detail}
                onClick={() => editCheck(true)}
              >
                {check.equal ? <Check size={13} /> : <CircleAlert size={13} />}
                {check.label}
              </button>
            )}
          </div>
          {problem && !stale && (
            <button
              className="solver-goto"
              onClick={() => reveal(problem.line, problem.column)}
            >
              <CornerDownLeft size={14} />
              Go to line {problem.line}, column {problem.column}
            </button>
          )}
          <div
            className="solver-stream"
            ref={area}
            onScroll={(e) => {
              const el = e.currentTarget;
              setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 16);
            }}
          >
            {log.stdout && <pre aria-label="Standard output">{log.stdout}</pre>}
            {log.stderr && (
              <pre className="solver-stderr" aria-label="Diagnostics">
                {log.stderr}
              </pre>
            )}
            {result?.message && <p>{result.message}</p>}
            {!log.stdout && !log.stderr && !result?.message && !busy && (
              <p>The program produced no output.</p>
            )}
            {busy && <i className="solver-caret" />}
          </div>
          {result?.status === "ok" && <ByteStrip text={log.stdout} />}
        </>
      ) : (
        <div className="solver-idle" data-waiting={!!missingBytes}>
          <div className="solver-mascot">
            <Braces size={86} strokeWidth={0.55} />
            <Owl size={52} />
          </div>
          {missingBytes ? (
            <ReferenceBytes
              key={rev}
              size={missingBytes}
              apply={reuse}
              reference={referenceInput}
            />
          ) : (
            <>
              <strong>
                {expected ? "Ready to check output" : "Ready for a run"}
              </strong>
              {origin && (
                <span className="reference-origin" role="status">
                  {origin}
                </span>
              )}
              <span>
                Press <kbd>Ctrl</kbd> <kbd>Enter</kbd> to see output here.
              </span>
            </>
          )}
        </div>
      )}
    </section>
  );
}
