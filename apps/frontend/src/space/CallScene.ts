import {
  BufferAttribute,
  BufferGeometry,
  Color,
  type Fog,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  Vector3,
} from "three";
import type { CallModel } from "./callModel";
import type { SpaceNode } from "./layout";
import type { Stage } from "./stage";

const tint = {
  reached: new Color("#85adff"),
  apart: new Color("#56657f"),
  external: new Color("#d7a65c"),
  entry: new Color("#f2f6ff"),
  focus: new Color("#81e3d3"),
  caller: new Color("#c59bff"),
  dim: new Color("#232c3b"),
  link: new Color("#3b4a64"),
  dimLink: new Color("#1a2230"),
};

/** What the reader looks at right now. */
export interface Attention {
  focus: string | null;
  /** The focused function with its callers and callees. */
  near: Set<string>;
  hover: number | null;
}

/** Functions as balls, calls as lines and a ring around the focused one. */
export class CallScene {
  readonly balls: InstancedMesh;
  private readonly lines: LineSegments;
  private readonly links: [SpaceNode, SpaceNode][];
  private readonly halo: Mesh;
  private readonly group = new Group();

  constructor(
    private readonly stage: Stage,
    private readonly model: CallModel,
  ) {
    const { nodes, index, extent } = model.space;
    this.balls = new InstancedMesh(
      new IcosahedronGeometry(1, nodes.length > 2500 ? 1 : 3),
      new MeshStandardMaterial({ roughness: 0.38, metalness: 0.12 }),
      nodes.length,
    );
    this.links = model.edges.flatMap(({ source, target }) => {
      const from = nodes[index.get(source) ?? -1],
        to = nodes[index.get(target) ?? -1];
      return from && to ? [[from, to] as [SpaceNode, SpaceNode]] : [];
    });
    this.lines = drawLinks(this.links);
    this.halo = new Mesh(
      new RingGeometry(1.25, 1.42, 48),
      new MeshBasicMaterial({ color: tint.focus, transparent: true }),
    );
    this.halo.visible = false;
    this.group.add(this.balls, this.lines, this.halo);

    const { scene, controls } = stage;
    scene.add(this.group);
    const fog = scene.fog as Fog;
    fog.near = extent * 3 + 30;
    fog.far = extent * 9 + 150;
    controls.minDistance = 3;
    controls.maxDistance = extent * 6 + 80;
    controls.maxPolarAngle = Math.PI;
    controls.enableRotate = true;
    this.arrange(0.001);
    stage.play("arrange", 720, (t) => this.arrange(t));
  }

  /** Layers settle from the entry downwards, in call order. */
  private arrange(t: number) {
    const { nodes, layers } = this.model.space;
    const matrix = new Matrix4();
    nodes.forEach((node, i) => {
      const late = (node.layer / Math.max(1, layers)) * 0.5;
      const grown = Math.max(0.001, Math.min(1, (t - late) / (1 - late)));
      const size = node.radius * grown;
      matrix.makeScale(size, size, size).setPosition(node.x, node.y, node.z);
      this.balls.setMatrixAt(i, matrix);
    });
    this.balls.instanceMatrix.needsUpdate = true;
    if (t === 1) this.balls.computeBoundingSphere();
  }

  /** Colour answers one question: what does the focused function touch? */
  paint({ focus, near, hover }: Attention) {
    const { space, root } = this.model;
    const own = ({ id, fn, reached }: SpaceNode) => {
      if (id === root) return tint.entry;
      if (fn.external) return tint.external;
      return reached ? tint.reached : tint.apart;
    };
    const color = new Color();
    space.nodes.forEach((node, i) => {
      color.copy(node.id === focus ? tint.focus : own(node));
      if (focus && !near.has(node.id)) color.lerp(tint.dim, 0.72);
      if (i === hover) color.lerp(tint.entry, 0.45);
      this.balls.setColorAt(i, color);
    });
    this.balls.instanceColor!.needsUpdate = true;

    const colors = this.lines.geometry.getAttribute("color");
    this.links.forEach(([from, to], i) => {
      const { r, g, b } =
        from.id === focus
          ? tint.focus
          : to.id === focus
            ? tint.caller
            : focus
              ? tint.dimLink
              : tint.link;
      colors.setXYZ(i * 2, r, g, b);
      colors.setXYZ(i * 2 + 1, r, g, b);
    });
    colors.needsUpdate = true;
    this.stage.draw();
  }

  /** Moves the ring and the camera to a function and its neighbours. */
  approach(target: SpaceNode | undefined, neighbours: number) {
    this.halo.visible = !!target;
    if (target) {
      const { camera, controls } = this.stage;
      const at = new Vector3(target.x, target.y, target.z);
      this.halo.position.copy(at);
      this.halo.scale.setScalar(target.radius);
      const side = camera.position.clone().sub(controls.target).setY(0);
      if (side.lengthSq() < 0.01) side.set(0.5, 0, 1);
      const reach = Math.min(30, 15 + neighbours * 0.25);
      const from = side.normalize().multiplyScalar(reach).add(at);
      from.y += reach * 0.42;
      this.stage.fly(from, at);
    }
    this.stage.draw();
  }

  /** Shows the whole program. */
  overview(time = 700) {
    const { layers, extent } = this.model.space;
    const depth = (layers - 1) * 3.4 * 1.9;
    const reach =
      Math.max(extent * 1.45, depth * 0.95, 9) /
      Math.min(1, this.stage.camera.aspect);
    this.stage.fly(
      new Vector3(reach * 0.75, reach * 0.62 - depth * 0.28, reach * 1.35),
      new Vector3(0, -depth / 2, 0),
      time,
    );
  }

  /** The ring always faces the reader. */
  turnHalo() {
    if (this.halo.visible)
      this.halo.quaternion.copy(this.stage.camera.quaternion);
  }

  close() {
    this.stage.clear(this.group);
  }
}

function drawLinks(links: [SpaceNode, SpaceNode][]) {
  const points = links.flatMap(([a, b]) => [a.x, a.y, a.z, b.x, b.y, b.z]);
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(points), 3),
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(points.length), 3),
  );
  return new LineSegments(
    geometry,
    new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
  );
}
