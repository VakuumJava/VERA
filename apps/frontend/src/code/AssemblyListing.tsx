import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  FileCode2,
  Fingerprint,
  ListStart,
  PencilLine,
  Repeat2,
} from "lucide-react";
import { useNotes } from "../edits/annotations";
import { usePatchedCode } from "../edits/patches";
import { useAppearance } from "../lib/appearance";
import { callTargets } from "../lib/calls";
import { useKeyLabel } from "../lib/keymap";
import { notify } from "../lib/notice";
import { toReit } from "../lib/solver";
import { useWorkspace } from "../lib/store";
import type { FunctionDetail, Instruction } from "../lib/types";
import { Asm } from "./Asm";
import { useListingWindow } from "./useListingWindow";

/** Rows `first` to `last`, in listing order. The anchor is where the reader
 *  began, so extending the range keeps that end in place. */
function useRange(fn: FunctionDetail, selected: number) {
  const request = useWorkspace((s) => s.paneRequest?.assemblySelection);
  const [range, setRange] = useState<{
    start: number;
    end: number;
    extending: boolean;
  } | null>(null);
  useEffect(() => setRange(null), [fn.address]);
  useEffect(() => {
    if (!request) return;
    const row = (address: string) =>
      fn.instructions.findIndex((i) => i.address === address);
    const start = row(request.anchor),
      end = row(request.cursor);
    if (start >= 0 && end >= 0) setRange({ start, end, extending: false });
  }, [fn, request]);

  const anchor = range?.end === selected ? range.start : selected;
  const first = Math.min(anchor, selected),
    last = Math.max(anchor, selected);
  return {
    anchor,
    first,
    last,
    count: first < 0 ? 0 : last - first + 1,
    extending: !!range?.extending,
    toggle: () =>
      setRange((old) =>
        old?.extending
          ? null
          : { start: selected, end: selected, extending: true },
      ),
    select: (row: number, extend: boolean) => {
      const keep = anchor >= 0 && (extend || range?.extending);
      setRange({ start: keep ? anchor : row, end: row, extending: false });
    },
  };
}
type Range = ReturnType<typeof useRange>;

const sizeOf = (instructions: Instruction[]) =>
  instructions.reduce(
    (sum, i) => sum + i.bytes.replace(/\s/g, "").length / 2,
    0,
  );

function RangeActions({
  fn,
  name,
  selected,
  range,
}: {
  fn: FunctionDetail;
  name: string;
  selected: number;
  range: Range;
}) {
  const set = useWorkspace((s) => s.set);
  const binaryId = useWorkspace((s) => s.binaryId);
  const patchKey = useKeyLabel("patch"),
    signatureKey = useKeyLabel("signature");
  const { first, last, count, extending } = range;
  const chosen = count ? fn.instructions.slice(first, last + 1) : [];

  /** The rows with their addresses, or null after saying why not. */
  const listing = () => {
    if (chosen.length > 128) {
      notify("Select up to 128 arithmetic instructions.");
      return null;
    }
    return chosen.map((i) => `${i.address}: ${i.text}`).join("\n");
  };
  const toPad = () => {
    const source = listing();
    if (!source) return;
    if (source.length > 16384)
      notify(
        "This selection exceeds 16,384 characters. Choose a smaller range.",
      );
    else
      set({
        view: "pad",
        padRequest: source,
        paneRequest: { pane: "assembly" },
      });
  };
  const invert = () => {
    const source = listing();
    if (!source || !binaryId) return;
    toReit({ source, startLine: first + 1 }, `${fn.name} · Assembly`, {
      mode: "assembly",
      listing: {
        pane: "assembly",
        binaryId,
        functionAddress: fn.address,
        range: {
          anchor: fn.instructions[range.anchor].address,
          cursor: fn.instructions[selected].address,
        },
      },
    });
  };

  return (
    <div className="assembly-actions">
      <button
        disabled={selected < 0}
        aria-pressed={extending}
        title="Mark one end and select the other row"
        onClick={range.toggle}
      >
        <ListStart size={14} />
        Range
      </button>
      <span>
        {extending
          ? "Select the other end"
          : count > 1
            ? `${count} instructions selected`
            : "Shift-click to extend"}
      </span>
      <button
        disabled={selected < 0}
        title={`Change the selected instruction · ${patchKey}`}
        onClick={() =>
          set({
            prompt: {
              kind: "patch",
              address: fn.instructions[selected].address,
            },
          })
        }
      >
        <PencilLine size={14} />
        Change
      </button>
      <button
        disabled={!count}
        title={`Byte signature of the selection · ${signatureKey}`}
        onClick={() =>
          set({
            prompt: {
              kind: "signature",
              address: chosen[0].address,
              name,
              length: count > 1 ? sizeOf(chosen) : undefined,
            },
          })
        }
      >
        <Fingerprint size={14} />
        Signature
      </button>
      <button
        disabled={!count}
        title="Copy selected instructions and addresses to the assembly pad"
        onClick={toPad}
      >
        <FileCode2 size={14} />
        To pad
      </button>
      <button
        className="listing-reit"
        disabled={!count || !binaryId}
        title="Invert one register chain in REIT"
        aria-label="Send selected instructions to REIT"
        onClick={invert}
      >
        <Repeat2 size={14} />
        REIT
      </button>
    </div>
  );
}

/** The instructions of one function, with calls, comments and your patches. */
export function AssemblyListing({
  fn,
  renamed,
}: {
  fn: FunctionDetail;
  renamed: Map<string, string>;
}) {
  const state = useWorkspace();
  const notes = useNotes();
  const commentKey = useKeyLabel("comment");
  const codeSize = useAppearance((s) => s.codeSize);
  const calls = useMemo(() => callTargets(fn), [fn]);
  const patched = usePatchedCode(fn.address);
  const changed = useMemo(
    () => ({
      after: new Map((patched ?? []).map((g) => [g.after, g.listing])),
      replaced: new Set((patched ?? []).flatMap((g) => g.replaces)),
    }),
    [patched],
  );
  const selected = useMemo(
    () => fn.instructions.findIndex((i) => i.address === state.address),
    [fn, state.address],
  );
  const range = useRange(fn, selected);

  const list = useRef<HTMLDivElement>(null);
  const windowed = useListingWindow<HTMLTableRowElement>(
    list,
    fn.instructions.length,
    selected,
    Math.max(27, codeSize + 14),
    32,
  );
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      list.current
        ?.querySelector(".selected")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [fn, state.address, state.paneRequest, state.selectedOp]);

  const spacer = (height: number) =>
    height > 0 && (
      <tr aria-hidden="true" className="listing-spacer">
        <td colSpan={3} style={{ height }} />
      </tr>
    );
  return (
    <>
      <RangeActions
        fn={fn}
        name={renamed.get(fn.name) ?? fn.name}
        selected={selected}
        range={range}
      />
      <div className="scroll-pane assembly-list" ref={list}>
        <table aria-rowcount={fn.instructions.length + 1}>
          <thead>
            <tr>
              <th>Address</th>
              <th>Bytes</th>
              <th>Instruction</th>
            </tr>
          </thead>
          <tbody>
            {spacer(windowed.before)}
            {fn.instructions
              .slice(windowed.begin, windowed.end)
              .map((instruction, offset) => {
                const { address, bytes, text } = instruction;
                const index = windowed.begin + offset;
                const inRange = index >= range.first && index <= range.last;
                const call = calls.get(address),
                  comment = notes.get(address)?.comment,
                  replacement = changed.after.get(address);
                return (
                  <tr
                    key={address}
                    aria-rowindex={index + 2}
                    ref={windowed.measure}
                    data-index={index}
                    data-at={address}
                    data-replaced={changed.replaced.has(address) || undefined}
                    className={
                      index === selected
                        ? "selected"
                        : inRange
                          ? "in-range"
                          : ""
                    }
                    aria-selected={inRange}
                    onClick={(e) => {
                      range.select(index, e.shiftKey);
                      const op = fn.operations.find(
                        (o) => o.address === address,
                      );
                      state.set({
                        address,
                        inspection: null,
                        selectedOp: op?.id ?? null,
                      });
                    }}
                  >
                    <td>
                      <button
                        className="text-link mono"
                        title="Select instruction"
                      >
                        {address}
                      </button>
                    </td>
                    <td className="mono muted">{bytes}</td>
                    <td className="mono instruction-text">
                      <Asm text={text} renamed={renamed} />
                      {call && (
                        <button
                          className="assembly-jump"
                          data-peek={call.address}
                          aria-label={`Open ${call.name || call.address}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            state.navigate(call.address, { callSite: address });
                          }}
                        >
                          <ArrowUpRight size={13} />
                        </button>
                      )}
                      {comment && (
                        <button
                          className="asm-note"
                          title={`Edit this comment · ${commentKey}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            state.set({ prompt: { kind: "comment", address } });
                          }}
                        >
                          ; {comment}
                        </button>
                      )}
                      {replacement && (
                        <ul className="asm-patched" aria-label="Your code here">
                          {replacement.map((row) => (
                            <li key={row.address}>
                              <span>
                                <Asm text={row.text} renamed={renamed} />
                              </span>
                              <code title={row.address}>{row.bytes}</code>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                );
              })}
            {spacer(windowed.after)}
          </tbody>
        </table>
      </div>
    </>
  );
}
