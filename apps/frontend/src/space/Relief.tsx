import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Box, Grid2X2, ZoomIn } from "lucide-react";
import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  Fog,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { bytes as size } from "../lib/api";
import { addressOf, functionAt, offsetLabel } from "../hex/hexdata";
import { useFunctions } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { NoStage } from "./NoStage";
import {
  SectionList,
  Trail,
  type ViewProps,
  classes,
  outside,
  sectionTone,
} from "./byteParts";
import { cellPlace, cellRange, cellSections, zoomRange } from "./layout";
import { useClick, useStage } from "./useStage";

/** The file as a landscape: height is entropy, colour is the kind of bytes. */
export function Relief(props: ViewProps) {
  const { map, binary, trail, setTrail } = props;
  const { host, stage, failed, retry } = useStage();
  const functions = useFunctions().data;
  const [paint, setPaint] = useState<"content" | "section">("content");
  const [flat, setFlat] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const mesh = useRef<InstancedMesh | null>(null);
  const frame = useRef<LineSegments | null>(null);
  const levels = useRef<number[]>([]);
  const side = 2 ** map.cells.order;
  const count = map.cells.entropy.length;
  const unit = 24 / side;
  // Seen from above the columns lie flat, so none hides its neighbour.
  const height = (entropy: number) => (flat ? 0.12 : 0.12 + (entropy / 8) * 6);
  const sections = useMemo(
    () => binary.metadata?.sections ?? [],
    [binary.metadata],
  );
  const owners = useMemo(() => cellSections(map, sections), [map, sections]);
  useEffect(() => {
    setPicked(null);
    setHover(null);
  }, [map]);

  const view = (top: boolean, time = 620) => {
    if (!stage) return;
    stage.controls.enableRotate = !top;
    const aspect = Math.min(1, stage.camera.aspect * 0.86);
    stage.fly(
      top
        ? new Vector3(0, 33 / aspect, 0.01)
        : new Vector3(17 / aspect, 19 / aspect, 23 / aspect),
      new Vector3(0, top ? 0 : 1, 0),
      time,
    );
  };
  useEffect(() => {
    if (!stage) return;
    const cells = new InstancedMesh(
      new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ roughness: 0.62, metalness: 0.05 }),
      count,
    );
    const outline = new LineSegments(
      new EdgesGeometry(new BoxGeometry(1, 1, 1)),
      new LineBasicMaterial({ color: "#f2f6ff" }),
    );
    outline.visible = false;
    const matrix = new Matrix4();
    const goal = map.cells.entropy.map((e) => height(e));
    const from = goal.map((_, i) => levels.current[i] ?? 0.05);
    const raise = (t: number) => {
      for (let i = 0; i < count; i++) {
        const h = from[i] + (goal[i] - from[i]) * t;
        levels.current[i] = h;
        const { x, z } = cellPlace(map, i);
        matrix.makeScale(unit * 0.9, h, unit * 0.9);
        matrix.setPosition(x * unit, h / 2, z * unit);
        cells.setMatrixAt(i, matrix);
      }
      levels.current.length = count;
      cells.instanceMatrix.needsUpdate = true;
      if (t === 1) cells.computeBoundingSphere();
    };
    raise(0);
    const group = new Group();
    group.add(cells, outline);
    stage.scene.add(group);
    const fog = stage.scene.fog as Fog;
    fog.near = 80;
    fog.far = 260;
    stage.controls.minDistance = 6;
    stage.controls.maxDistance = 90;
    stage.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    mesh.current = cells;
    frame.current = outline;
    stage.play("raise", 520, raise);
    return () => {
      mesh.current = null;
      frame.current = null;
      stage.clear(group);
    };
  }, [stage, map, flat]);
  useEffect(() => view(flat, 0), [stage]);
  useEffect(() => {
    if (!stage || !mesh.current) return;
    const color = new Color();
    for (let i = 0; i < count; i++) {
      color.set(
        paint === "content"
          ? (classes[map.cells.classes[i]]?.tone ?? outside)
          : sectionTone(owners[i]),
      );
      mesh.current.setColorAt(i, color);
    }
    mesh.current.instanceColor!.needsUpdate = true;
    stage.draw();
  }, [stage, map, paint, owners, flat]);
  const shown = hover ?? picked;
  useEffect(() => {
    if (!stage || !frame.current) return;
    frame.current.visible = shown !== null;
    if (shown !== null) {
      const { x, z } = cellPlace(map, shown);
      const h = height(map.cells.entropy[shown]);
      frame.current.position.set(x * unit, h / 2, z * unit);
      frame.current.scale.set(unit * 0.98, h + 0.06, unit * 0.98);
    }
    stage.draw();
  }, [stage, shown, map, flat]);

  const at = (event: React.PointerEvent | React.MouseEvent) =>
    stage && mesh.current
      ? (stage.pick(event, mesh.current)?.instanceId ?? null)
      : null;
  const click = useClick((event) => setPicked(at(event)));
  const zoom = (cell: number) => {
    const next = zoomRange(map, cell);
    if (next)
      setTrail([
        ...trail,
        { ...next, name: `${size(next.end - next.start)} part` },
      ]);
  };
  const open = (cell: number) =>
    useWorkspace.getState().showPane("hex", {
      offset: `0x${cellRange(map, cell).start.toString(16)}`,
      length: Math.min(4096, map.cells.cell_size),
    });
  const detail = shown === null ? null : describe(shown);
  function describe(cell: number) {
    const { start, end } = cellRange(map, cell);
    const place = addressOf(sections, start);
    return {
      cell,
      start,
      end,
      entropy: map.cells.entropy[cell],
      kind: classes[map.cells.classes[cell]]?.label ?? "Unknown",
      section: place.section?.name || (place.section ? "(unnamed)" : null),
      address: place.address,
      fn: functions ? functionAt(functions, place.address) : undefined,
    };
  }
  return (
    <div className="space-body" aria-busy={props.busy}>
      <div
        className="space-stage"
        ref={host}
        {...click}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" && !e.buttons) setHover(at(e));
        }}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          const hit = at(e);
          if (hit !== null) zoom(hit);
        }}
        data-hot={hover !== null || undefined}
        role="img"
        aria-label={`Relief of ${count} blocks of ${map.cells.cell_size} bytes. Height is entropy. The section list and the entropy map in Overview hold the same data.`}
      >
        {failed && <NoStage retry={retry} />}
        <Trail {...props} />
        <div className="space-modes">
          <div className="segmented" role="group" aria-label="Relief colours">
            <button
              aria-pressed={paint === "content"}
              onClick={() => setPaint("content")}
            >
              Content
            </button>
            <button
              aria-pressed={paint === "section"}
              onClick={() => setPaint("section")}
            >
              Sections
            </button>
          </div>
          <button
            aria-pressed={flat}
            onClick={() => {
              setFlat(!flat);
              view(!flat);
            }}
          >
            {flat ? <Box size={14} /> : <Grid2X2 size={14} />}
            {flat ? "3D" : "From above"}
          </button>
        </div>
      </div>
      <aside className="space-panel" aria-label="Selected bytes">
        {detail ? (
          <header>
            <h2>
              <code>{offsetLabel(detail.start)}</code>
            </h2>
            <p>{detail.kind}</p>
            <dl className="space-facts">
              <div>
                <dt>Entropy</dt>
                <dd>{detail.entropy.toFixed(2)} of 8</dd>
              </div>
              <div>
                <dt>Bytes</dt>
                <dd>{detail.end - detail.start}</dd>
              </div>
              <div>
                <dt>Section</dt>
                <dd>{detail.section ?? "outside sections"}</dd>
              </div>
              {detail.address && (
                <div>
                  <dt>Address</dt>
                  <dd>
                    <code>{detail.address}</code>
                  </dd>
                </div>
              )}
              {detail.fn && (
                <div>
                  <dt>Function</dt>
                  <dd>{detail.fn.name}</dd>
                </div>
              )}
            </dl>
            <div className="space-actions">
              <button className="primary" onClick={() => open(detail.cell)}>
                Open HEX <ArrowUpRight size={14} />
              </button>
              <button
                disabled={!zoomRange(map, detail.cell)}
                title="Show one sixteenth of this view"
                onClick={() => zoom(detail.cell)}
              >
                <ZoomIn size={14} /> Closer
              </button>
            </div>
          </header>
        ) : (
          <header>
            <h2>File relief</h2>
            <p>
              Each column is {map.cells.cell_size} bytes. Neighbouring bytes
              stay neighbours. Height is entropy.
            </p>
            <ul className="space-key">
              {classes.map(
                (c, i) =>
                  paint === "content" &&
                  map.cells.classes.includes(i) && (
                    <li key={c.label} style={{ "--tone": c.tone } as never}>
                      {c.label}{" "}
                      <b>
                        {Math.round(
                          (map.cells.classes.filter((v) => v === i).length /
                            count) *
                            100,
                        )}
                        %
                      </b>
                    </li>
                  ),
              )}
            </ul>
          </header>
        )}
        <SectionList {...props} coloured={paint === "section"} />
        <p className="space-note">
          High entropy means close to random. It does not tell encryption from
          compression.
          {map.cells.sampled && " Large blocks were sampled."}
        </p>
      </aside>
    </div>
  );
}
