import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FileBox, FolderOpen, Keyboard, X } from "lucide-react";
import type { Draft, Inverse } from "../lib/solver";
import { api } from "../lib/api";
import { indexing } from "../lib/navigation";
import { useBinary } from "../lib/queries";
import { useLocalJob } from "../lib/useLocalJob";
import { type Document, checkReferenceInput } from "./runner";
import { ByteStrip } from "./hexText";
import { FormatInput } from "./FormatInput";
import { KeyField } from "./KeyField";
import { formatBytes } from "./formats";

export function ReferenceBytes({
  size,
  apply,
  reference,
}: {
  size: number;
  apply: (hex: string, origin?: string) => void;
  reference?: Draft["referenceInput"];
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const binary = useBinary().data;
  const request = useLocalJob<Inverse>();
  const lookup = reference?.lookup;
  const available =
    binary && lookup && binary.id === lookup.binaryId && !indexing(binary);
  useEffect(() => {
    if (!available) request.reset();
  }, [available, request.reset]);
  useEffect(() => {
    const result = request.result;
    const origin = result?.permutation?.origin;
    if (available && origin && result?.verified && result.target) {
      apply(
        result.target,
        `${origin.binary} · ${origin.section} · ${origin.address} · offset ${origin.offset}`,
      );
    }
  }, [request.result, available]);
  function readNamedBytes() {
    if (!available) return;
    setError("");
    void request.run(async (signal) => {
      const result = await api<Inverse>("/reit", {
        method: "POST",
        signal,
        body: JSON.stringify({
          mode: "bytes",
          source: lookup.fragment,
          language: lookup.language,
          start_line: lookup.startLine,
          swap_arrays: lookup.swapArrays,
          origin: { binary_id: lookup.binaryId },
        }),
      });
      if (
        !result.permutation?.origin ||
        !result.verified ||
        result.output_name !== reference?.name ||
        result.code !== reference.source ||
        result.target?.length !== 2 * size
      )
        throw Error(
          result.permutation?.lookup_error ||
            "Could not confirm the reference bytes in this file.",
        );
      return result;
    });
  }
  async function load(file: File) {
    request.reset();
    if (file.size !== size) {
      setError(`This file is ${file.size} B. Choose exactly ${size} B.`);
      return;
    }
    setError("");
    setReading(true);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      // The input or active document may have changed while reading.
      if (picker.current) apply(formatBytes(data, "hex"));
    } catch {
      setError("Could not read this file. Choose another file or paste hex.");
    } finally {
      setReading(false);
    }
  }
  return (
    <>
      <strong>Waiting for reference bytes</strong>
      <span>Paste {2 * size} hex digits in Input or load the raw bytes.</span>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="Reference byte file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}
      />
      <div className="reference-actions">
        {available && (
          <button
            className="primary"
            disabled={reading || request.busy}
            onClick={readNamedBytes}
          >
            <FileBox size={15} />
            <span>
              {request.busy
                ? "Reading…"
                : `Read ${reference.name} from ${binary.name}`}
            </span>
          </button>
        )}
        <button
          disabled={reading || request.busy}
          onClick={() => picker.current?.click()}
        >
          <FolderOpen size={15} />
          {reading ? "Reading…" : `Load ${size}-byte file`}
        </button>
      </div>
      {(error || request.error) && (
        <span role="alert">{error || request.error?.message}</span>
      )}
    </>
  );
}

/** What the program reads: text, and a key that is kept apart from it. */
export function StandardInput({
  file,
  reference,
  update,
}: {
  file: Document;
  reference: ReturnType<typeof checkReferenceInput>;
  update: (next: Partial<Draft>) => void;
}) {
  const hintId = useId();
  const inputSize = useMemo(
    () =>
      reference
        ? `${reference.count ?? "–"} / ${reference.bytes} B`
        : `${new TextEncoder().encode(file.stdin).length} B`,
    [reference, file.stdin],
  );
  return (
    <section className="solver-input">
      <header className="solver-pane-head">
        <Keyboard size={16} />
        <h2>Input</h2>
        <code>{reference ? "hex" : "stdin"}</code>
        <span className="spacer" />
        <small>{inputSize}</small>
        <FormatInput
          input={file.stdin}
          hexOnly={!!reference}
          apply={(stdin) => update({ stdin })}
        />
        <button
          className="icon-button"
          title="Clear input"
          aria-label="Clear input"
          disabled={!file.stdin}
          onClick={() => update({ stdin: "" })}
        >
          <X size={14} />
        </button>
      </header>
      <textarea
        aria-label="Standard input"
        aria-describedby={reference?.issue ? hintId : undefined}
        aria-invalid={reference?.issue && file.stdin ? true : undefined}
        required={!!reference}
        autoFocus={reference?.count === 0}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        value={file.stdin}
        onChange={(e) => update({ stdin: e.target.value })}
        placeholder={
          reference
            ? `${reference.bytes * 2} hex digits, spaces optional`
            : file.key === undefined
              ? "Type or paste input here…"
              : "Output bytes in hex"
        }
      />
      {reference?.issue ? (
        <div
          id={hintId}
          role="status"
          className="solver-byte-strip solver-input-hint"
          title={reference.issue}
        >
          {reference.issue}
        </div>
      ) : file.key === undefined ? (
        <ByteStrip text={file.stdin} />
      ) : (
        <KeyField value={file.key} onChange={(key) => update({ key })} />
      )}
    </section>
  );
}
