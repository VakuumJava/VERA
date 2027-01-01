import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Box, Grid2X2 } from "lucide-react";
import { animate } from "../lib/appearance";
import { valueFormats } from "./values";

// Orthographic camera over one cuboid per bit. X runs along a byte, Z across
// rows, Y is bit height. The same mesh flattens to a top-down byte matrix.
type Camera = { yaw: number; elevation: number };
const home = { yaw: 0.42, elevation: 0.88 };
const overhead = { yaw: 0, elevation: Math.PI / 2 };
const maxHeight = 1.0;
const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
const reduced = () => !animate();

function mesh(width: number, camera: Camera) {
  const columns = width > 32 ? 16 : 8;
  const rows = Math.ceil(width / columns);
  const { yaw, elevation } = camera;
  const sine = Math.sin(yaw),
    cos = Math.cos(yaw);
  const cosEl = Math.cos(elevation),
    sinEl = Math.sin(elevation);
  const depth = (x: number, z: number) => x * sine + z * cos;
  const project = (x: number, z: number) => [
    (x * cos - z * sine) * 32,
    depth(x, z) * sinEl * 32,
  ];
  const cells = Array.from({ length: width }, (_, i) => {
    const x = (i % columns) - (columns - 1) / 2;
    const z = Math.floor(i / columns) - (rows - 1) / 2;
    const half = 0.435;
    return {
      i,
      index: width - i - 1,
      depth: depth(x, z),
      center: project(x, z),
      vertical: cosEl * 32,
      bottom: [
        project(x - half, z - half),
        project(x + half, z - half),
        project(x + half, z + half),
        project(x - half, z + half),
      ],
    };
  }).sort((a, b) => a.depth - b.depth);
  const w = (columns * cos + rows * sine) * 32;
  const h = ((rows * cos + columns * sine) * sinEl + maxHeight * cosEl) * 32;
  return {
    cells,
    box: [
      -w / 2 - 10,
      -h / 2 - maxHeight * cosEl * 16 - 9,
      w + 20,
      h + 18,
    ].join(" "),
  };
}
const points = (face: number[][]) =>
  face.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");

// The camera determines the footprint and draw order. A value change only
// moves the top face of changed bits, even while the other columns animate.
const BitColumn = memo(function BitColumn({
  cell,
  digit,
  level,
  id,
  hot,
  flat,
  sides,
  hover,
}: {
  cell: ReturnType<typeof mesh>["cells"][number];
  digit: string;
  level: number;
  id: string;
  hot: boolean;
  flat: boolean;
  sides: boolean;
  hover: (index: number) => void;
}) {
  const lit = digit === "1";
  const { bottom, vertical, center } = cell;
  const rise = vertical * (0.23 + (maxHeight - 0.23) * level);
  const top = bottom.map(([x, y]) => [x, y - rise]);
  return (
    <g
      data-bit={cell.index}
      onPointerEnter={() => hover(cell.index)}
      strokeLinejoin="round"
    >
      {sides && (
        <>
          <polygon
            points={points([top[1], top[2], bottom[2], bottom[1]])}
            fill={lit ? "#224791" : "#141e2b"}
            stroke={lit ? "#3865bc" : "#283346"}
          />
          <polygon
            points={points([top[2], top[3], bottom[3], bottom[2]])}
            fill={lit ? "#396cd0" : "#1a2332"}
            stroke={lit ? "#4874cf" : "#334158"}
          />
        </>
      )}
      <polygon
        points={points(top)}
        fill={hot ? "#e1e6ef" : `url(#${id}${lit ? "lit" : "off"})`}
        stroke={hot ? "#fff" : lit ? "#b6d2ff" : "#455972"}
        strokeWidth={hot ? 1.7 : 0.8}
      />
      <text
        x={center[0]}
        y={center[1] - rise}
        fill={lit || hot ? "#101f36" : "#c1cede"}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={flat ? 14 : 11}
        fontWeight={lit ? 700 : 500}
        pointerEvents="none"
      >
        {digit}
      </text>
    </g>
  );
});

export const BitScene = memo(function BitScene({
  value,
  width,
  compact = false,
}: {
  value: string;
  width: number;
  compact?: boolean;
}) {
  const bits = valueFormats(value, width).binary;
  const [camera, setCamera] = useState(home),
    [flat, setFlat] = useState(false);
  const id = useId().replace(/:/g, "");
  const [active, setActive] = useState<number | null>(null);
  const [levels, setLevels] = useState(() =>
    reduced() ? Array.from(bits, Number) : Array(bits.length).fill(0),
  );
  const last = useRef(levels);
  const drag = useRef<{ x: number; y: number; camera: Camera } | null>(null);
  const motion = useRef(0);
  function moveTo(target: Camera) {
    cancelAnimationFrame(motion.current);
    if (reduced()) {
      setCamera(target);
      return;
    }
    const start = performance.now();
    const move = (time: number) => {
      const progress = clamp((time - start) / 300, 0, 1);
      const t = progress * progress * (3 - 2 * progress);
      setCamera(
        progress === 1
          ? target
          : {
              yaw: camera.yaw + (target.yaw - camera.yaw) * t,
              elevation:
                camera.elevation + (target.elevation - camera.elevation) * t,
            },
      );
      if (progress < 1) motion.current = requestAnimationFrame(move);
    };
    motion.current = requestAnimationFrame(move);
  }
  useEffect(() => () => cancelAnimationFrame(motion.current), []);
  useEffect(() => {
    const goal = Array.from(bits, Number);
    const from = goal.map((_, i) => last.current[i] ?? 0);
    const update = (next: number[]) => {
      last.current = next;
      setLevels(next);
    };
    if (reduced() || flat || goal.every((v, i) => from[i] === v)) {
      update(goal);
      return;
    }
    let frame = 0;
    const start = performance.now();
    function step(time: number) {
      const t = (time - start) / 420;
      update(
        t >= 1
          ? goal
          : goal.map((v, i) => {
              const k = clamp((t - (i / goal.length) * 0.23) / 0.77, 0, 1);
              return from[i] + (v - from[i]) * (1 - Math.pow(1 - k, 3));
            }),
      );
      if (t < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [bits, flat]);
  const hover = useCallback((index: number) => {
    if (!drag.current) setActive(index);
  }, []);
  const { cells, box } = useMemo(
    () => mesh(bits.length, camera),
    [bits.length, camera],
  );
  const bit = active === null ? null : clamp(active, 0, width - 1);
  const litCount = bits.split("1").length - 1;
  return (
    <figure className={compact ? "bit-scene compact" : "bit-scene"}>
      <figcaption>
        <span>
          {bit === null ? (
            <>
              {width} bits <span className="bit-dot">·</span> {litCount} set
            </>
          ) : (
            <>
              Bit {bit} <span className="bit-dot">·</span>{" "}
              {bits[width - bit - 1]} <span className="bit-dot">·</span>{" "}
              <code>0x{(1n << BigInt(bit)).toString(16)}</code>
            </>
          )}
        </span>
        <button
          type="button"
          title={flat ? "Show 3D bits" : "Show flat bits"}
          aria-label={flat ? "Show 3D bits" : "Show flat bits"}
          className="bit-view"
          onClick={() => {
            setFlat(!flat);
            moveTo(flat ? home : overhead);
          }}
        >
          {flat ? <Box size={14} /> : <Grid2X2 size={14} />}
          {flat ? "3D" : "2D"}
        </button>
      </figcaption>
      <svg
        viewBox={box}
        role="slider"
        aria-label="Inspect bits"
        aria-valuemin={0}
        aria-valuemax={width - 1}
        aria-valuenow={bit ?? 0}
        aria-valuetext={`Bit ${bit ?? 0}, value ${bits[width - (bit ?? 0) - 1]}`}
        tabIndex={0}
        className={flat ? "bits-flat" : "bits-projected"}
        onPointerDown={(e) => {
          const index = (e.target as Element)
            .closest("g[data-bit]")
            ?.getAttribute("data-bit");
          if (index) setActive(Number(index));
          if (flat) return;
          cancelAnimationFrame(motion.current);
          drag.current = { x: e.clientX, y: e.clientY, camera };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start) return;
          setCamera({
            yaw: clamp(
              start.camera.yaw + (e.clientX - start.x) * 0.006,
              0.05,
              1.15,
            ),
            elevation: clamp(
              start.camera.elevation - (e.clientY - start.y) * 0.009,
              0.3,
              1.35,
            ),
          });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerLeave={() => {
          if (!drag.current) setActive(null);
        }}
        onDoubleClick={() => {
          if (!flat) moveTo(home);
        }}
        onFocus={() => setActive((a) => a ?? 0)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          const current = bit ?? 0;
          const next: Record<string, number> = {
            ArrowRight: current + 1,
            ArrowUp: current + 1,
            ArrowLeft: current - 1,
            ArrowDown: current - 1,
            Home: 0,
            End: width - 1,
          };
          if (e.key in next) {
            e.preventDefault();
            setActive(clamp(next[e.key], 0, width - 1));
          }
        }}
      >
        <title>
          {flat
            ? "Bit values from most to least significant"
            : "Drag to rotate · Double click to reset · Arrow keys inspect bits"}
        </title>
        <defs>
          <linearGradient id={id + "lit"} x1="0" x2="0.45" y1="0" y2="1">
            <stop stopColor="#bdd9ff" />
            <stop offset="1" stopColor="#6499ff" />
          </linearGradient>
          <linearGradient id={id + "off"} x1="0" x2="0.75" y1="0" y2="1">
            <stop stopColor="#3a485c" />
            <stop offset="1" stopColor="#243040" />
          </linearGradient>
        </defs>
        {cells.map((cell) => (
          <BitColumn
            key={cell.i}
            cell={cell}
            id={id}
            digit={bits[cell.i]}
            level={levels[cell.i] ?? Number(bits[cell.i])}
            hot={bit === cell.index}
            hover={hover}
            flat={flat}
            sides={camera !== overhead}
          />
        ))}
      </svg>
      <div
        className="binary-string"
        aria-label={bits}
        onPointerLeave={() => setActive(null)}
      >
        {bits.match(/.{1,8}/g)?.map((b, i) => (
          <span key={i}>
            {Array.from(b, (v, j) => {
              const index = width - 1 - i * 8 - j;
              return (
                <span
                  key={j}
                  className={index === bit ? "active-bit" : ""}
                  onPointerEnter={() => setActive(index)}
                >
                  {v}
                </span>
              );
            })}
          </span>
        ))}
      </div>
    </figure>
  );
});
