import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { pastedBytes, usePatchedBytes, usePatches } from "../edits/patches";
import { bytes as sizeLabel } from "../lib/api";
import { actionOf, useKeymap } from "../lib/keymap";
import { menuPoint, useMenu } from "../lib/menu";
import { openFunction } from "../lib/navigation";
import { notify } from "../lib/notice";
import { useBinary, useFunctions } from "../lib/queries";
import { keyOf } from "../lib/shortcuts";
import { useWorkspace } from "../lib/store";
import type { Address, BinaryInfo, FunctionDetail } from "../lib/types";
import { Empty, ErrorState } from "../ui/Common";
import { DataPanel } from "./DataPanel";
import { HexActions } from "./HexActions";
import { HexRow } from "./HexRow";
import { HexToolbar } from "./HexToolbar";
import {
  addressOf,
  functionAt,
  hex,
  offsetLabel,
  offsetOf,
  ROW,
} from "./hexdata";
import { hexKeys } from "./hexKeys";
import { hexMenu } from "./hexMenu";
import { usePages } from "./usePages";
import { HEAD, useRowWindow } from "./useRowWindow";
import { useSelectionActions } from "./useSelectionActions";
import { useTypedBytes } from "./useTypedBytes";

// Bytes after the cursor that the data panel reads.
const AHEAD = 128;
const unchanged = new Map<number, number>();

export function HexPane() {
  const binary = useBinary().data;
  if (!binary)
    return (
      <Empty title="No binary selected">
        Import a binary to inspect its bytes.
      </Empty>
    );
  return <Bytes key={binary.id} binary={binary} />;
}

function offsetFrom(target: EventTarget | null) {
  const value = (target as Element | null)
    ?.closest?.("[data-offset]")
    ?.getAttribute("data-offset");
  return value ? Number(value) : null;
}

function Bytes({ binary }: { binary: BinaryInfo }) {
  const state = useWorkspace();
  const client = useQueryClient();
  const functions = useFunctions().data;
  const sections = useMemo(
    () => binary.metadata?.sections ?? [],
    [binary.metadata],
  );
  const total = binary.size;

  // The selection runs from the anchor to the cursor, in either direction.
  const [{ anchor, cursor }, setRange] = useState({ anchor: 0, cursor: 0 });
  const low = Math.min(anchor, cursor),
    high = Math.max(anchor, cursor),
    length = high - low + 1;
  const [problem, setProblem] = useState<string | null>(null);

  const rows = useRowWindow(Math.ceil(total / ROW));
  const { reveal, scroller, first } = rows;
  const go = useCallback(
    (
      offset: number,
      {
        length = 1,
        align = "auto" as "auto" | "center",
        from = undefined as number | undefined,
      } = {},
    ) => {
      const cursor = Math.max(0, Math.min(total - 1, offset));
      const last = Math.min(total - 1, cursor + Math.max(1, length) - 1);
      setProblem(null);
      setRange({ anchor: from ?? last, cursor });
      reveal(Math.floor(cursor / ROW), align);
    },
    [total, reveal],
  );
  const jump = useCallback(
    (offset: number, length = 1) => go(offset, { length, align: "center" }),
    [go],
  );

  const pages = usePages(binary.id, [
    low,
    Math.min(total - 1, low + AHEAD),
    ...rows.items.map((item) => (item.index + first) * ROW),
  ]);
  const runs = usePatches().data;
  const saved = usePatchedBytes();
  const [original, showOriginal] = useState(false);
  const changes = original ? unchanged : saved;
  const { draft, type, flush, discard } = useTypedBytes();
  const byteAt = (offset: number) =>
    draft.get(offset) ?? changes.get(offset) ?? pages.byteAt(offset);

  const near = useMemo(() => {
    const data: number[] = [];
    for (let i = low; i < Math.min(total, low + AHEAD); i++) {
      const value = byteAt(i);
      if (value === undefined) break;
      data.push(value);
    }
    return new Uint8Array(data);
  }, [low, total, pages.version, changes, draft]);

  const place = addressOf(sections, low);
  const owner = functions ? functionAt(functions, place.address) : undefined;
  const actions = useSelectionActions({
    low,
    high,
    address: place.address,
    owner,
    flush,
    read: async () => {
      const data = await pages.read(low, high);
      for (const layer of [changes, draft])
        for (const [offset, value] of layer)
          if (offset >= low && offset <= high) data[offset - low] = value;
      return data;
    },
  });

  const [editing, setEditing] = useState(false);
  // The second digit of a byte is still to come.
  const half = useRef(false);
  const column = useRef<"hex" | "text">("hex");
  const focus = () => scroller.current?.focus({ preventScroll: true });
  const edit = (on: boolean) => {
    half.current = false;
    setEditing(on);
    if (on) {
      showOriginal(false);
      focus();
    } else void flush();
  };

  // Another pane asked for an offset, or the reader moved to another address.
  const request = state.paneRequest;
  useEffect(() => {
    if (request?.pane === "hex" && request.offset) {
      const offset = Number(BigInt(request.offset));
      if (Number.isSafeInteger(offset) && offset < total)
        jump(offset, request.length ?? 1);
      else setProblem("This offset is outside the file.");
      return;
    }
    const target = state.address ?? state.functionAddress;
    if (!target) return;
    const offset = offsetOf(sections, target);
    if (offset === null) {
      setProblem(
        `${target} has no bytes in the file. It exists only in memory.`,
      );
      return;
    }
    const instruction = client
      .getQueryData<FunctionDetail>([
        "function",
        binary.id,
        state.functionAddress,
      ])
      ?.instructions.find((i) => i.address === state.address);
    jump(
      offset,
      instruction ? instruction.bytes.replace(/\s/g, "").length / 2 : 1,
    );
  }, [state.address, request, sections]);
  const follow = (address: Address) => {
    const offset = offsetOf(sections, address);
    if (offset === null)
      setProblem(`${address} is mapped but has no bytes in the file.`);
    else jump(offset);
  };

  // Selecting with the pointer. Following a byte back into the code panes is
  // explicit, so browsing never loses the reader's place.
  const dragging = useRef(false);
  useEffect(() => {
    const stop = () => (dragging.current = false);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  // The menu opens after the clicked byte became the selection, so its
  // actions work on what is highlighted.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menuAt) return;
    useMenu.getState().open({
      ...menuAt,
      title:
        length > 1
          ? `${length.toLocaleString()} bytes`
          : hex(byteAt(low) ?? 0, 2),
      detail: place.address ?? offsetLabel(low),
      entries: hexMenu({
        offset: low,
        length,
        mapped: !!place.address,
        owner,
        editing,
        actions,
        startEditing: () => edit(true),
        openOwner: () => {
          if (!owner) return;
          openFunction(binary, owner.address, owner.name);
          state.set({ address: place.address, selectedOp: null });
        },
      }),
    });
  }, [menuAt]);

  useEffect(() => {
    hexKeys.run = (action) => {
      if (action === "patch") edit(true);
      else actions.signature();
    };
    return () => {
      hexKeys.run = null;
    };
  });

  function paste(text: string) {
    const data =
      column.current === "text"
        ? new TextEncoder().encode(text)
        : pastedBytes(text);
    if (!data?.length) {
      notify("The clipboard has no hex bytes. Example: 48 8b 05.");
      return;
    }
    void actions
      .write([{ offset: low, bytes: data }], `paste at ${offsetLabel(low)}`)
      .then(() => go(low, { length: data.length }));
  }

  /** Changes a byte with a typed key. False when the key means something else. */
  function typeKey(event: React.KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === "Backspace" || event.key === "Delete") {
      const back = event.key === "Backspace" && !half.current;
      half.current = false;
      if (length > 1) actions.restore();
      else {
        const target = back ? Math.max(0, low - 1) : low;
        const value = pages.byteAt(target);
        if (value !== undefined) type(target, value);
        go(target);
      }
      return true;
    }
    if (column.current === "text") {
      if (!/^[\x20-\x7e]$/.test(event.key)) return false;
      type(low, event.key.charCodeAt(0));
      go(low + 1);
      return true;
    }
    const key = keyOf(event.nativeEvent);
    if (!/^[0-9a-f]$/.test(key)) return false;
    const digit = parseInt(key, 16),
      now = byteAt(low) ?? 0;
    if (half.current) type(low, (now & 0xf0) | digit);
    else type(low, (digit << 4) | (now & 0x0f));
    go(half.current ? low + 1 : low);
    half.current = !half.current;
    return true;
  }

  /** Where the arrow and page keys lead, or undefined for other keys. */
  function moveOf(event: React.KeyboardEvent): number | undefined {
    const control = event.ctrlKey || event.metaKey;
    const line = cursor - (cursor % ROW);
    switch (event.key) {
      case "ArrowLeft":
        return cursor - 1;
      case "ArrowRight":
        return cursor + 1;
      case "ArrowUp":
        return cursor - ROW;
      case "ArrowDown":
        return cursor + ROW;
      case "PageUp":
        return cursor - ROW * rows.page();
      case "PageDown":
        return cursor + ROW * rows.page();
      case "Home":
        return control ? 0 : line;
      case "End":
        return control ? total - 1 : line + ROW - 1;
    }
  }

  /** True when the key did something here. */
  function press(event: React.KeyboardEvent) {
    const control = event.ctrlKey || event.metaKey;
    if (control && event.code === "KeyC") {
      if (window.getSelection()?.toString()) return false;
      actions.copy("hex", "Selected bytes");
      return true;
    }
    if (editing && event.key === "Escape") {
      edit(false);
      return true;
    }
    // Typing that is not saved yet simply disappears.
    if (control && event.code === "KeyZ" && discard()) {
      half.current = false;
      return true;
    }
    if (editing && typeKey(event)) return true;
    if (!editing && !control && !event.altKey) {
      const { custom } = useKeymap.getState();
      const action = actionOf(custom, keyOf(event.nativeEvent));
      if (action === "patch" || action === "signature") {
        hexKeys.run?.(action);
        return true;
      }
    }
    const next = event.altKey ? undefined : moveOf(event);
    if (next === undefined) return false;
    half.current = false;
    const target = Math.max(0, Math.min(total - 1, next));
    go(target, { from: event.shiftKey ? anchor : target });
    return true;
  }

  const summary = () => {
    if (length > 1)
      return `${length.toLocaleString()} bytes · ${offsetLabel(low)} to ${offsetLabel(high)}`;
    if (editing)
      return "Type hex digits, or text in the ASCII column. Esc ends editing.";
    if (!saved.size) return sizeLabel(total);
    const noun = saved.size === 1 ? "byte" : "bytes";
    return `${sizeLabel(total)} · ${saved.size.toLocaleString()} ${noun} changed`;
  };

  /** One row with the changes drawn over it, and a bit for each of them. */
  const rowAt = (start: number) => {
    let bytes = pages.slice(start, ROW);
    let edited = 0;
    if (!bytes || (!changes.size && !draft.size)) return { bytes, edited };
    const source = bytes;
    for (let i = 0; i < source.length; i++) {
      const value = draft.get(start + i) ?? changes.get(start + i);
      if (value === undefined || value === source[i]) continue;
      if (!edited) bytes = source.slice();
      bytes[i] = value;
      edited |= 1 << i;
    }
    return { bytes, edited };
  };

  const top = rows.items[0]?.start ?? HEAD;
  const bottom = rows.height - (rows.items.at(-1)?.end ?? 0);
  return (
    <div className="hex-pane panel-fill">
      <HexToolbar
        binary={binary}
        offset={cursor}
        place={place}
        owner={owner}
        patched={!!runs?.length}
        original={original}
        editing={editing}
        go={jump}
        showOriginal={(on) => {
          if (on) edit(false);
          showOriginal(on);
        }}
        edit={edit}
      />
      {problem && (
        <p className="hex-problem" role="status">
          {problem}
        </p>
      )}
      <div className="hex-body">
        {pages.failed ? (
          <ErrorState
            error={pages.failed.error}
            retry={() => pages.failed?.refetch()}
          />
        ) : (
          <div
            className="scroll-pane hex-table"
            ref={scroller}
            role="group"
            tabIndex={0}
            data-editing={editing || undefined}
            aria-label={`Bytes of ${binary.name}. Arrow keys move, Shift extends the selection.${editing ? " Hex digits change the bytes." : ""}`}
            onPaste={(e) => {
              if (!editing) return;
              e.preventDefault();
              paste(e.clipboardData.getData("text/plain"));
            }}
            onContextMenu={(e) => {
              // The menu key has no pointer position.
              const pointed = e.clientX || e.clientY;
              const offset = pointed ? offsetFrom(e.target) : cursor;
              if (offset === null) return;
              e.preventDefault();
              if (offset < low || offset > high) go(offset);
              setMenuAt(menuPoint(e));
            }}
            onPointerDown={(e) => {
              if (e.button) return;
              const offset = offsetFrom(e.target);
              if (offset === null) return;
              dragging.current = true;
              half.current = false;
              const inText = (e.target as Element).closest(".ascii");
              column.current = inText ? "text" : "hex";
              go(offset, { from: e.shiftKey ? anchor : offset });
              e.preventDefault();
              focus();
            }}
            onPointerOver={(e) => {
              const offset = dragging.current ? offsetFrom(e.target) : null;
              if (offset !== null)
                setRange((r) => ({ anchor: r.anchor, cursor: offset }));
            }}
            onKeyDown={(e) => {
              if (press(e)) e.preventDefault();
            }}
          >
            <table style={{ height: rows.height }}>
              <thead>
                <tr>
                  <th>OFFSET</th>
                  {Array.from({ length: ROW }, (_, i) => (
                    <th key={i} data-hot={cursor % ROW === i || undefined}>
                      {hex(i, 2).toUpperCase()}
                    </th>
                  ))}
                  <th>ASCII</th>
                </tr>
              </thead>
              <tbody>
                {top > HEAD && <Space height={top - HEAD} />}
                {rows.items.map((item) => {
                  const start = (item.index + first) * ROW,
                    end = start + ROW;
                  const { bytes, edited } = rowAt(start);
                  const selected = low < end && high >= start;
                  return (
                    <HexRow
                      key={start}
                      start={start}
                      width={Math.min(ROW, total - start)}
                      chunk={bytes}
                      edited={edited}
                      low={selected ? low : -1}
                      high={selected ? high : -1}
                      cursor={cursor >= start && cursor < end ? cursor : -1}
                    />
                  );
                })}
                <Space height={Math.max(0, bottom)} />
              </tbody>
            </table>
          </div>
        )}
        <DataPanel bytes={near} meta={binary.metadata} follow={follow} />
      </div>
      <HexActions
        summary={summary()}
        length={length}
        editing={editing}
        actions={{
          ...actions,
          // A button in the footer must not keep the keyboard from the bytes.
          fill: (value) => {
            focus();
            actions.fill(value);
          },
          restore: () => {
            focus();
            actions.restore();
          },
        }}
      />
    </div>
  );
}

/** Stands in for the rows above or below the drawn ones. */
const Space = ({ height }: { height: number }) => (
  <tr aria-hidden="true" className="hex-space">
    <td style={{ height }} />
  </tr>
);
