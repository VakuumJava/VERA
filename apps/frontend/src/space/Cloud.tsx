import { useEffect, useRef, useState } from "react";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  EdgesGeometry,
  Fog,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  Vector3,
} from "three";
import { bytes as size } from "../lib/api";
import { NoStage } from "./NoStage";
import { SectionList, Trail, type ViewProps } from "./byteParts";
import { evenness } from "./layout";
import { useStage } from "./useStage";

function dot() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const pen = canvas.getContext("2d")!;
  const glow = pen.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, "#fff");
  glow.addColorStop(0.45, "#fffd");
  glow.addColorStop(1, "#fff0");
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 32, 32);
  return new CanvasTexture(canvas);
}

/** Every pair of neighbouring bytes as a point. Text, code and random data
 *  leave different shapes. */
export function Cloud(props: ViewProps) {
  const { map, binary } = props;
  const { cloud } = map;
  const { host, stage, failed, retry } = useStage();
  const labels = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const cube = useRef<Points | null>(null);
  const edge = 20;
  const total = cloud.points.length / 4;
  useEffect(() => {
    if (!stage) return;
    const place = (v: number) => ((v + 0.5) / cloud.axis - 0.5) * edge;
    const positions = new Float32Array(total * 3),
      colors = new Float32Array(total * 3);
    let most = 1;
    for (let i = 0; i < total; i++)
      most = Math.max(most, cloud.points[i * 4 + 3]);
    const color = new Color(),
      low = new Color("#6d9bff"),
      middle = new Color("#81e3d3"),
      high = new Color("#fff3c9");
    for (let i = 0; i < total; i++) {
      const [x, y, z, n] = cloud.points.slice(i * 4, i * 4 + 4);
      positions.set([place(x), place(y), place(z)], i * 3);
      const heat = Math.log(n) / Math.log(Math.max(2, most));
      if (heat < 0.5) color.lerpColors(low, middle, heat * 2);
      else color.lerpColors(middle, high, heat * 2 - 1);
      colors.set([color.r, color.g, color.b], i * 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    geometry.setAttribute("color", new BufferAttribute(colors, 3));
    const texture = dot();
    const material = new PointsMaterial({
      size: Math.max(0.42, Math.min(0.95, 9 / Math.cbrt(total + 1))),
      map: texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      opacity: 0.001,
    });
    const points = new Points(geometry, material);
    const frame = new LineSegments(
      new EdgesGeometry(new BoxGeometry(edge, edge, edge)),
      new LineBasicMaterial({ color: "#3a4863" }),
    );
    // The printable range on every axis, where plain text gathers.
    const text = (0x7f - 0x20) / 256;
    const zone = new LineSegments(
      new EdgesGeometry(new BoxGeometry(edge * text, edge * text, edge * text)),
      new LineBasicMaterial({
        color: "#81e3d3",
        transparent: true,
        opacity: 0.55,
      }),
    );
    zone.position.setScalar(((0x20 + 0x7f) / 2 / 256 - 0.5) * edge);
    const group = new Group();
    group.add(frame, zone, points);
    stage.scene.add(group);
    const fog = stage.scene.fog as Fog;
    fog.near = 40;
    fog.far = 140;
    stage.controls.minDistance = 8;
    stage.controls.maxDistance = 80;
    stage.controls.maxPolarAngle = Math.PI;
    stage.controls.enableRotate = true;
    cube.current = points;
    stage.play("fade", 420, (t) => {
      material.opacity = 0.92 * t;
    });
    return () => {
      cube.current = null;
      texture.dispose();
      stage.clear(group);
    };
  }, [stage, map]);
  useEffect(() => {
    if (!stage) return;
    const aspect = Math.min(1, stage.camera.aspect * 0.82);
    stage.fly(
      new Vector3(23 / aspect, 14 / aspect, 28 / aspect),
      new Vector3(),
      0,
    );
    const marks: Record<string, Vector3> = {
      origin: new Vector3(-10.6, -10.6, -10.6),
      x: new Vector3(11, -10.6, -10.6),
      y: new Vector3(-10.6, 11, -10.6),
      z: new Vector3(-10.6, -10.6, 11),
      text: new Vector3(-0.2, -0.2, -0.2),
    };
    stage.onFrame = () => {
      for (const element of labels.current?.children ?? []) {
        const label = element as HTMLElement;
        const at = stage.project(marks[label.dataset.id!]);
        label.style.opacity = at ? "1" : "0";
        if (!at) continue;
        // A corner near the edge keeps its label inside the view.
        const half = label.offsetWidth / 2 + 4,
          x = Math.max(
            half,
            Math.min((host.current?.clientWidth ?? 0) - half, at.x),
          );
        label.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
      }
    };
    stage.draw();
    return () => {
      stage.onFrame = null;
    };
  }, [stage]);
  const step = 256 / cloud.axis;
  const span = (v: number) => {
    const low = (v * step).toString(16).padStart(2, "0"),
      high = (v * step + step - 1).toString(16).padStart(2, "0");
    return step === 1 ? low : `${low}–${high}`;
  };
  const even = evenness(cloud);
  const point =
    hover === null ? null : cloud.points.slice(hover * 4, hover * 4 + 4);
  return (
    <div className="space-body" aria-busy={props.busy}>
      <div
        className="space-stage"
        ref={host}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse" || e.buttons || !stage || !cube.current)
            return;
          setHover(stage.pick(e, cube.current)?.index ?? null);
        }}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`Byte triplet cloud of ${binary.name}. ${cloud.distinct} distinct groups in ${cloud.triplets} triplets. The panel states the same numbers.`}
      >
        {failed && <NoStage retry={retry} />}
        <Trail {...props} />
        <div
          className="space-labels space-axes"
          ref={labels}
          aria-hidden="true"
        >
          <span data-id="origin">00</span>
          <span data-id="x">1st byte FF</span>
          <span data-id="y">2nd byte FF</span>
          <span data-id="z">3rd byte FF</span>
          <span data-id="text" data-focus>
            text
          </span>
        </div>
      </div>
      <aside className="space-panel" aria-label="Byte cloud facts">
        <header>
          <h2>Byte cloud</h2>
          <p>
            Every three consecutive bytes become one point. Brighter points
            repeat more often.
          </p>
          <dl className="space-facts">
            <div>
              <dt>Triplets read</dt>
              <dd>{cloud.triplets.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Distinct groups</dt>
              <dd>{cloud.distinct.toLocaleString()}</dd>
            </div>
            <div title="Occupied groups compared with uniformly random bytes of the same length">
              <dt>Spread against random</dt>
              <dd>{(even * 100).toFixed(even < 0.1 ? 1 : 0)}%</dd>
            </div>
            <div>
              <dt>Under the pointer</dt>
              <dd>
                {point ? (
                  <code>
                    {span(point[0])} {span(point[1])} {span(point[2])} ×{" "}
                    {point[3].toLocaleString()}
                  </code>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
        </header>
        <section className="space-guide">
          <h3>How to read it</h3>
          <p>Text stays inside the marked cube, bytes 20 to 7E.</p>
          <p>Machine code draws planes and lines around common opcodes.</p>
          <p>Compressed or encrypted bytes fill the cube evenly.</p>
        </section>
        <SectionList {...props} coloured={false} />
        {(cloud.sampled || cloud.shown < cloud.distinct) && (
          <p className="space-note">
            {cloud.sampled &&
              `Sampled ${size(cloud.bytes_read)} of this range. `}
            {cloud.shown < cloud.distinct &&
              `Showing the ${cloud.shown.toLocaleString()} most frequent groups.`}
          </p>
        )}
      </aside>
    </div>
  );
}
