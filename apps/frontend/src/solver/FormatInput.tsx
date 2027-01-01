import { useMemo, useState } from "react";
import { ArrowLeftRight, Copy, CornerDownLeft } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { Modal } from "../ui/Common";
import { detect, formatBytes, labels, parse, type Format } from "./formats";
import { limit } from "./examples";

function Picker({
  name,
  value,
  onSelect,
}: {
  name: string;
  value: Format;
  onSelect: (v: Format) => void;
}) {
  return (
    <select
      aria-label={name}
      value={value}
      onChange={(e) => onSelect(e.target.value as Format)}
    >
      {Object.entries(labels).map(([id, title]) => (
        <option value={id} key={id}>
          {title}
        </option>
      ))}
    </select>
  );
}

export function FormatInput({
  input,
  apply,
  fromOutput = false,
  knownOutput = false,
  hexOnly = false,
}: {
  input: string;
  apply: (v: string) => void;
  fromOutput?: boolean;
  knownOutput?: boolean;
  hexOnly?: boolean;
}) {
  const toHex = knownOutput || hexOnly;
  const [active, show] = useState(false);
  const [text, change] = useState("");
  const [source, read] = useState<Format>("hex");
  const [target, write] = useState<Format>("utf8");
  const [reverse, setReverse] = useState(false);
  const preview = useMemo(() => {
    if (!active) return null;
    try {
      if (text.length > limit || new TextEncoder().encode(text).length > limit)
        throw Error("Choose up to 128 KiB to convert.");
      const data = parse(text, source);
      if (reverse) data.reverse();
      return {
        ok: true as const,
        n: data.length,
        value: formatBytes(data, target),
      };
    } catch (error) {
      return { ok: false as const, message: (error as Error).message };
    }
  }, [text, source, target, active, reverse]);
  const valid = preview?.ok;
  const over =
    valid &&
    new TextEncoder().encode(preview.value).length >
      (knownOutput ? 16384 : limit);
  const title = knownOutput
    ? "Convert known output"
    : fromOutput
      ? "Convert output"
      : "Convert input";
  const close = () => {
    show(false);
    change("");
    setReverse(false);
  };
  return (
    <>
      <button
        className="icon-button solver-convert"
        title={title}
        aria-label={title}
        onClick={() => {
          const mode = detect(input);
          read(mode);
          write(mode === "hex" && !toHex ? "array" : "hex");
          change(input);
          show(true);
        }}
      >
        <ArrowLeftRight size={15} />
      </button>
      <Modal
        open={active}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={title}
        description={
          knownOutput
            ? "Convert the supplied bytes to hex for REIT. Check the source format before applying."
            : "Convert bytes locally. Your program input changes only when you apply the result."
        }
      >
        <div className="solver-conversion">
          <div>
            <Picker name="From format" value={source} onSelect={read} />
            {toHex ? (
              <>
                <span aria-hidden="true">→</span>
                <span>Hex</span>
              </>
            ) : (
              <>
                <button
                  title="Swap formats"
                  aria-label="Swap formats"
                  disabled={!valid || over}
                  onClick={() => {
                    if (valid) {
                      read(target);
                      write(source);
                      change(preview.value);
                    }
                  }}
                >
                  <ArrowLeftRight size={15} />
                </button>
                <Picker name="To format" value={target} onSelect={write} />
              </>
            )}
          </div>
          <label>
            Source
            <textarea
              aria-label="Input to convert"
              value={text}
              rows={3}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <label className="conversion-reverse">
            <input
              type="checkbox"
              checked={reverse}
              onChange={(e) => setReverse(e.target.checked)}
            />
            Reverse byte order
          </label>
          <label>
            Result {valid && <small>{preview.n} bytes</small>}
            <textarea
              readOnly
              aria-label="Converted result"
              value={valid ? preview.value : ""}
              rows={3}
              spellCheck={false}
            />
          </label>
          {preview && !preview.ok && <p role="alert">{preview.message}</p>}
          {over && (
            <p role="alert">
              {knownOutput
                ? "REIT accepts up to 8192 output bytes."
                : "The result exceeds the 128 KiB input limit."}
            </p>
          )}
        </div>
        <div className="modal-actions">
          <button
            disabled={!valid}
            onClick={() => valid && void copyText(preview.value, "Result")}
          >
            <Copy size={14} />
            Copy
          </button>
          <button
            disabled={!valid || over}
            className="primary"
            onClick={() => {
              if (valid) {
                apply(preview.value);
                close();
              }
            }}
          >
            <CornerDownLeft size={14} />
            {knownOutput ? "Use as output" : "Use as input"}
          </button>
        </div>
      </Modal>
    </>
  );
}
