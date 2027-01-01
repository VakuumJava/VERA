import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileBox,
  ArrowLeftRight,
  Hash,
  Shuffle,
} from "lucide-react";
import { copyText } from "../lib/clipboard";
import { download } from "../lib/api";
import type { Inverse } from "../lib/solver";
import { formatBytes, parse } from "./formats";

function displayText(bytes: Uint8Array) {
  try {
    const text = formatBytes(bytes, "utf8");
    // Show the actual hex for control characters and invalid sequences.
    return !text.trim() || /[\p{C}\u2028\u2029]/u.test(text) ? null : text;
  } catch {
    return null;
  }
}

function glyph(hex: string) {
  const byte = parseInt(hex, 16);
  return byte > 32 && byte < 127
    ? String.fromCharCode(byte)
    : byte === 32
      ? "␣"
      : hex;
}

export function IndexMap({
  result,
  current,
  select,
  swap,
  openRaw,
}: {
  result: Inverse;
  current: number;
  select: (index: number, focus?: boolean) => void;
  swap: () => void;
  openRaw?: (index: number) => void;
}) {
  const { order, origin, lookup_error } = result.permutation!;
  const { input_name: input, output_name: reference, value, trace } = result;
  const recovered =
    result.verified && value !== null ? parse(value, "hex") : null;
  const text = recovered ? displayText(recovered) : null;
  const [expanded, expand] = useState(false);
  const [showHex, setHex] = useState(text === null);
  const long = order.length > 36;
  const pin = order.length > 18 && input.length + reference.length <= 40;
  const index = current < 0 ? 0 : current;
  const row = trace[index];
  const active = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current < 0) return;
    const cell = active.current;
    const scroller = cell?.closest(".reit-scroll");
    if (!cell || !scroller) return;
    const box = cell.getBoundingClientRect(),
      viewport = scroller.getBoundingClientRect();
    if (box.bottom > viewport.bottom)
      scroller.scrollTop += box.bottom - viewport.bottom + 6;
    const visibleTop =
      viewport.top + (pin ? (detail.current?.offsetHeight ?? 0) : 0);
    if (box.top < visibleTop) scroller.scrollTop -= visibleTop - box.top + 6;
  }, [current, pin]);
  return (
    <div className="index-map">
      <div
        className="index-answer"
        data-ready={!!recovered}
        data-long={long}
        data-expanded={expanded}
      >
        <div className="index-title">
          <span>
            {recovered ? "Recovered" : "Reconstruct"} <code>{input}</code>
          </span>
          <small>
            {order.length} {order.length === 1 ? "byte" : "bytes"}
          </small>
        </div>
        {recovered && value ? (
          <>
            <div className="index-value">
              <button
                className="index-copy"
                aria-label="Copy recovered value"
                title={text === null ? "Copy hex" : "Copy text"}
                onClick={() => void copyText(text ?? value, "Recovered value")}
              >
                <code dir="ltr">{text ?? value}</code>
                <Copy size={15} />
              </button>
              <button
                className="icon-button"
                title="Save exact bytes without a trailing newline"
                aria-label="Save recovered bytes"
                onClick={() =>
                  download(
                    input + (text === null ? ".bin" : ".txt"),
                    recovered,
                    "application/octet-stream",
                  )
                }
              >
                <Download size={15} />
              </button>
            </div>
            {text !== null && (
              <button
                className="index-hex"
                aria-label="Copy recovered hex"
                title="Copy hex"
                onClick={() => void copyText(value, "Hex bytes")}
              >
                <code>{value.match(/../g)?.join(" ")}</code>
              </button>
            )}
            {long && (
              <button
                className="index-expand"
                aria-expanded={expanded}
                onClick={() => expand(!expanded)}
              >
                <ChevronDown size={13} />
                {expanded
                  ? "Collapse value"
                  : "Show all " + order.length + " bytes"}
              </button>
            )}
            <div className="index-check">
              <Check size={15} /> {order.length} / {order.length} comparisons
              matched
            </div>
          </>
        ) : (
          <p className="index-wait">
            Supply {order.length} {order.length === 1 ? "byte" : "bytes"} for{" "}
            <code>{reference}</code> in hex here or in Solver. The comparisons
            only give the byte order.
          </p>
        )}
        {origin && (
          <div
            className="index-origin"
            title="Initial file bytes. Later writes in the running program are not modeled."
          >
            <FileBox size={14} />
            <span>
              File bytes · <strong>{origin.binary}</strong> · {origin.section}{" "}
              <code>{origin.address}</code> · offset{" "}
              <code>{origin.offset}</code>
            </span>
          </div>
        )}
        {lookup_error && (
          <p className="index-warning" role="status">
            {lookup_error}
          </p>
        )}
      </div>
      <div className="index-detail">
        <div className="index-direction">
          <Shuffle size={14} />
          <strong>Index map</strong>
          <button
            className="icon-button"
            aria-label="Copy index order"
            title="Copy index order"
            onClick={() =>
              void copyText("[" + order.join(", ") + "]", "Index order")
            }
          >
            <Copy size={13} />
          </button>
          <span className="spacer" />
          {recovered && (
            <button
              className="index-base"
              aria-pressed={showHex}
              aria-label="Show bytes in hex"
              title={
                showHex
                  ? "Show printable ASCII characters"
                  : "Show each byte in hex"
              }
              onClick={() => setHex(!showHex)}
            >
              Hex
            </button>
          )}
          <button
            className="index-swap"
            aria-label="Swap array direction"
            title="Swap source and result. Clears supplied bytes."
            onClick={swap}
          >
            <ArrowLeftRight size={14} /> Swap
          </button>
        </div>
        <div className="index-current" ref={detail} data-pin={pin}>
          <div className="index-focus" aria-live="polite">
            <button
              title="Locate comparison"
              aria-label="Locate comparison"
              onClick={() => select(index)}
            >
              <code>
                {input}[{index}]
              </code>
              <ArrowLeft size={14} />
              <code>
                {reference}[{order[index]}]
              </code>
              {row.after && <code className="index-byte">0x{row.after}</code>}
            </button>
            <button
              title={openRaw ? "Open comparison in RAW" : "Jump to comparison"}
              aria-label={
                openRaw ? "Open comparison in RAW" : "Jump to comparison"
              }
              className="index-jump"
              onClick={() => (openRaw ? openRaw(index) : select(index))}
            >
              L{row.line} <ArrowUpRight size={12} />
            </button>
          </div>
          {row.address && (
            <div className="index-address">
              <Hash size={12} />
              Comparison at <code>{row.address}</code>
            </div>
          )}
        </div>
        <div
          className="index-cells"
          style={{ "--length": order.length } as CSSProperties}
          role="group"
          aria-label="Byte comparisons"
        >
          {trace.map((entry, i) => (
            <button
              key={i}
              style={
                { "--delay": Math.min(i * 11, 150) + "ms" } as CSSProperties
              }
              ref={index === i ? active : undefined}
              aria-pressed={index === i}
              tabIndex={index === i ? 0 : -1}
              aria-label={
                entry.inverse + (entry.after ? " · 0x" + entry.after : "")
              }
              title={
                entry.forward +
                (entry.after ? " · 0x" + entry.after : "") +
                " · L" +
                entry.line
              }
              onClick={() => select(i)}
              onKeyDown={(event) => {
                const grid = event.currentTarget.parentElement!;
                const columns =
                  getComputedStyle(grid).gridTemplateColumns.split(" ").length;
                const targets: Record<string, number> = {
                  ArrowLeft: i - 1,
                  ArrowRight: i + 1,
                  ArrowUp: i - columns,
                  ArrowDown: i + columns,
                  Home: 0,
                  End: trace.length - 1,
                };
                const next = targets[event.key];
                if (next === undefined) return;
                event.preventDefault();
                if (next < 0 || next >= trace.length) return;
                select(next, false);
                (grid.children[next] as HTMLButtonElement).focus();
              }}
            >
              <small>{i}</small>
              <strong>
                {entry.after
                  ? showHex
                    ? entry.after
                    : glyph(entry.after)
                  : "?"}
              </strong>
              <span>{order[i]}</span>
            </button>
          ))}
        </div>
        <div className="index-legend">
          <span>
            <i />
            {input} index
          </span>
          <span>
            <i />
            {reference} index
          </span>
        </div>
        <p className="index-scope">
          Only the indexed equalities are checked. Other conditions, calls and
          input/output are outside this calculation.
        </p>
      </div>
    </div>
  );
}
