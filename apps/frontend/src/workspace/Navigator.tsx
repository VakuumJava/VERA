import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Binary, Columns2, Keyboard, Workflow } from "lucide-react";
import { useBinary, useFunctions } from "../lib/queries";
import { useAnnotations } from "../edits/annotations";
import { usePatches } from "../edits/patches";
import { functionAt } from "../hex/hexdata";
import { openFunction } from "../lib/navigation";
import { useWorkspace, type Arrangement } from "../lib/store";
import type { Address, MarkColor } from "../lib/types";

interface Band {
  name: string;
  start: bigint;
  size: number;
  x: number;
  width: number;
  code: boolean;
  stored: number;
}

const layouts: { id: Arrangement; label: string; icon: typeof Columns2 }[] = [
  { id: "read", label: "Read", icon: BookOpen },
  { id: "split", label: "C and assembly", icon: Columns2 },
  { id: "graph", label: "C and graph", icon: Workflow },
  { id: "bytes", label: "Assembly and bytes", icon: Binary },
];

const tint: Record<MarkColor, string> = {
  red: "#ff7f8d",
  amber: "#f0b45b",
  green: "#83d08f",
  blue: "#7fb2ff",
  violet: "#c49bff",
};

// The whole mapped file in one strip: where code is, where the reader is,
// and one click to any other place.
export function Navigator() {
  const binary = useBinary().data;
  const functions = useFunctions().data;
  const notes = useAnnotations().data;
  const patches = usePatches().data;
  const address = useWorkspace((s) => s.address ?? s.functionAddress);
  const functionAddress = useWorkspace((s) => s.functionAddress);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const bands = useMemo<Band[]>(() => {
    const mapped = (binary?.metadata?.sections ?? [])
      .filter((s) => s.mapped && s.size > 0)
      .sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
    if (!mapped.length || !width) return [];
    // Square-root widths keep a small section visible beside a large one.
    const gap = 2,
      room = width - gap * (mapped.length - 1);
    const weight = mapped.map((s) => Math.sqrt(s.size));
    const sum = weight.reduce((a, b) => a + b, 0);
    let x = 0;
    return mapped.map((s, i) => {
      const w = Math.max(2, (weight[i] / sum) * room);
      const band = {
        name: s.name || "(unnamed)",
        start: BigInt(s.address),
        size: s.size,
        x,
        width: w,
        code: /EXEC/i.test(s.flags),
        stored: s.file_size,
      };
      x += w + gap;
      return band;
    });
  }, [binary, width]);
  const place = (value: Address | null | undefined) => {
    if (!value) return null;
    const at = BigInt(value);
    const band = bands.find(
      (b) => at >= b.start && at < b.start + BigInt(b.size),
    );
    return band
      ? band.x + (Number(at - band.start) / band.size) * band.width
      : null;
  };
  useEffect(() => {
    const element = canvas.current?.parentElement;
    if (!element) return;
    const watch = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width)),
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, [!!binary?.metadata]);
  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    if (!pen || !width) return;
    const height = 14,
      ratio = Math.min(2, window.devicePixelRatio);
    canvas.current!.width = width * ratio;
    canvas.current!.height = height * ratio;
    pen.scale(ratio, ratio);
    for (const band of bands) {
      pen.fillStyle = band.code ? "#24344f" : "#262e3b";
      pen.beginPath();
      pen.roundRect(band.x, 0, band.width, height, 2);
      pen.fill();
    }
    pen.fillStyle = "#5f86cf";
    for (const fn of functions ?? []) {
      if (fn.external) continue;
      const x = place(fn.address);
      const band =
        x === null ? null : bands.find((b) => x >= b.x && x <= b.x + b.width);
      if (x === null || !band) continue;
      pen.fillRect(
        x,
        2,
        Math.max(0.7, (fn.size / band.size) * band.width - 0.5),
        height - 4,
      );
    }
    for (const note of notes ?? []) {
      const x = place(note.address);
      if (x === null || !(note.bookmark || note.comment || note.color))
        continue;
      pen.fillStyle = note.color ? tint[note.color] : "#81e3d3";
      pen.fillRect(x - 0.75, 0, 1.5, height);
    }
    pen.fillStyle = "#ff9aa6";
    for (const run of patches ?? []) {
      const x = place(run.address);
      if (x !== null) pen.fillRect(x - 0.75, height - 5, 2, 5);
    }
  }, [bands, functions, notes, patches, width]);
  if (!binary?.metadata?.sections.some((s) => s.mapped && s.size > 0))
    return null;
  const at = (x: number) => {
    const band =
      bands.find((b) => x >= b.x && x <= b.x + b.width) ?? bands.at(-1);
    if (!band) return null;
    const part = Math.max(0, Math.min(0.999999, (x - band.x) / band.width));
    const target =
      `0x${(band.start + BigInt(Math.floor(part * band.size))).toString(16)}` as Address;
    return { band, target, fn: functionAt(functions ?? [], target) };
  };
  const over = hover === null ? null : at(hover);
  const jump = (x: number) => {
    const hit = at(x);
    if (!hit) return;
    const state = useWorkspace.getState();
    if (hit.fn) openFunction(binary, hit.fn.address, hit.fn.name);
    else {
      state.set({ address: hit.target, selectedOp: null, inspection: null });
      state.showPane("hex");
    }
  };
  const cursor = place(address);
  const current = functions?.find((f) => f.address === functionAddress);
  return (
    <div className="navigator">
      <div
        className="navigator-band"
        role="img"
        aria-label={`Address map. ${bands.map((b) => b.name).join(", ")}.${current ? ` Now in ${current.name}.` : ""} The function list and section table open the same places.`}
        onPointerMove={(e) =>
          setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)
        }
        onPointerLeave={() => setHover(null)}
        onClick={(e) =>
          jump(e.clientX - e.currentTarget.getBoundingClientRect().left)
        }
      >
        <canvas ref={canvas} aria-hidden="true" />
        {cursor !== null && (
          <i
            className="navigator-cursor"
            style={{ transform: `translateX(${cursor}px)` }}
          />
        )}
        {over && (
          <span
            className="navigator-tip"
            style={{
              left: Math.max(90, Math.min(width - 90, hover!)),
            }}
          >
            <strong>{over.fn?.name ?? over.band.name}</strong>
            <code>{over.target}</code>
          </span>
        )}
      </div>
      <div className="navigator-layouts" role="group" aria-label="Pane layout">
        {layouts.map((layout) => (
          <button
            key={layout.id}
            className="icon-button"
            aria-label={`Layout: ${layout.label}`}
            title={layout.label}
            onClick={() => useWorkspace.setState({ arrange: layout.id })}
          >
            <layout.icon size={15} />
          </button>
        ))}
        <button
          className="icon-button"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts · ?"
          onClick={() =>
            useWorkspace.getState().set({ prompt: { kind: "shortcuts" } })
          }
        >
          <Keyboard size={15} />
        </button>
      </div>
    </div>
  );
}
