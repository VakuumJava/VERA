import { bytes as size } from "../lib/api";
import type { BinaryInfo } from "../lib/types";
import { offsetLabel } from "../hex/hexdata";
import type { ByteMap } from "./layout";

export interface Span {
  start: number;
  end: number;
  name: string;
}
/** What the values of a block of bytes look like. */
export const classes = [
  { tone: "#2b3647", label: "Zero bytes" },
  { tone: "#8fa1bd", label: "One repeated byte" },
  { tone: "#81e3d3", label: "Mostly text" },
  { tone: "#6f9dff", label: "Code and mixed data" },
  { tone: "#fc8a5a", label: "Close to random" },
];
const sectionTones = [
  "#6f9dff",
  "#81e3d3",
  "#d7a65c",
  "#c59bff",
  "#8cd9b3",
  "#fc7c8c",
  "#76c5f0",
  "#e0cf7a",
];
/** Bytes that belong to no section. */
export const outside = "#3a465a";
export const sectionTone = (i: number) =>
  i < 0 ? outside : sectionTones[i % sectionTones.length];

export interface ViewProps {
  map: ByteMap;
  binary: BinaryInfo;
  trail: Span[];
  setTrail: (trail: Span[]) => void;
  busy: boolean;
}

/** The way back from a zoomed part to the whole file. */
export function Trail({ binary, trail, setTrail }: ViewProps) {
  return (
    <nav className="space-trail" aria-label="Visible part of the file">
      <button
        className="text-link"
        disabled={!trail.length}
        onClick={() => setTrail([])}
      >
        Whole file
      </button>
      {trail.map((span, i) => (
        <button
          key={i}
          className="text-link"
          disabled={i === trail.length - 1}
          onClick={() => setTrail(trail.slice(0, i + 1))}
        >
          {span.name}
        </button>
      ))}
      <span>
        {offsetLabel(trail.at(-1)?.start ?? 0)} to{" "}
        {offsetLabel(trail.at(-1)?.end ?? binary.size)}
      </span>
    </nav>
  );
}

/** Each section can fill the view alone. */
export function SectionList({
  binary,
  trail,
  setTrail,
  coloured,
}: ViewProps & { coloured: boolean }) {
  const sections = (binary.metadata?.sections ?? [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.file_size >= 64);
  const active = trail[0]?.name;
  return (
    <section>
      <h3>
        Sections <span>{sections.length}</span>
      </h3>
      <ul>
        {sections.map(({ s, i }) => (
          <li key={i}>
            <button
              aria-pressed={active === (s.name || "(unnamed)")}
              title={`Show only ${s.name || "this section"}`}
              onClick={() => {
                const start = Number(BigInt(s.offset));
                setTrail([
                  {
                    start,
                    end: Math.min(binary.size, start + s.file_size),
                    name: s.name || "(unnamed)",
                  },
                ]);
              }}
            >
              {coloured && <i style={{ background: sectionTone(i) }} />}
              <span>{s.name || "(unnamed)"}</span>
              <small>{size(s.file_size)}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
