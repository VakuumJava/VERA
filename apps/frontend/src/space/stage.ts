import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  type Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Intersection,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { animate } from "../lib/appearance";

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

// One canvas, one camera, and frames only when something changed. An idle
// view costs nothing, and a hidden one never draws.
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(42, 1, 0.1, 4000);
  readonly renderer: WebGLRenderer;
  readonly controls: OrbitControls;
  onFrame: (() => void) | null = null;
  private seat = new Vector3();
  private aim = new Vector3();
  private busy = false;
  private readonly ray = new Raycaster();
  private readonly tasks = new Map<
    string,
    { from: number; time: number; step: (t: number) => void }
  >();
  private readonly resize: ResizeObserver;
  private readonly seen: IntersectionObserver;
  private shown = true;
  private request = 0;
  private closed = false;
  private readonly wake = () => {
    if (!this.busy) this.draw();
  };

  constructor(
    private readonly host: HTMLElement,
    onLost: () => void,
  ) {
    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    });
    const { domElement: canvas } = this.renderer;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.scene.fog = new Fog(new Color("#0c0f15"), 60, 400);
    this.scene.add(new AmbientLight("#9fb4d6", 1.5));
    const key = new DirectionalLight("#ffffff", 2.3);
    key.position.set(5, 11, 7);
    this.scene.add(key);
    const rim = new DirectionalLight("#6f9dff", 0.8);
    rim.position.set(-8, 3, -6);
    this.scene.add(rim);
    host.prepend(canvas);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = animate();
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", this.wake);
    this.controls.addEventListener("start", () => this.tasks.delete("camera"));
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      // Closing a view releases its context on purpose.
      if (!this.closed) onLost();
    });
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.seen = new IntersectionObserver(([entry]) => {
      this.shown = entry.isIntersecting;
      if (this.shown) this.draw();
    });
    this.seen.observe(host);
    document.addEventListener("visibilitychange", this.wake);
    this.fit();
  }

  private fit() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  draw() {
    if (this.closed || this.request || !this.shown || document.hidden) return;
    this.request = requestAnimationFrame((now) => {
      this.request = 0;
      if (this.closed) return;
      for (const [name, task] of this.tasks) {
        const t = Math.min(1, (now - task.from) / task.time);
        task.step(ease(Math.max(0, t)));
        if (t >= 1) this.tasks.delete(name);
      }
      // At its distance limit OrbitControls reports a change on every update,
      // because of rounding. The camera itself says whether it moved.
      this.busy = true;
      this.controls.update();
      this.busy = false;
      const moving =
        this.camera.position.distanceToSquared(this.seat) > 1e-8 ||
        this.controls.target.distanceToSquared(this.aim) > 1e-8;
      this.seat.copy(this.camera.position);
      this.aim.copy(this.controls.target);
      this.renderer.render(this.scene, this.camera);
      this.onFrame?.();
      if (this.tasks.size || moving) this.draw();
    });
  }

  // A later task with the same name replaces the earlier one, so a new choice
  // always starts from what is on screen.
  play(name: string, time: number, step: (t: number) => void) {
    if (!animate()) {
      this.tasks.delete(name);
      step(1);
    } else this.tasks.set(name, { from: performance.now(), time, step });
    this.draw();
  }

  fly(position: Vector3, target: Vector3, time = 620) {
    const fromPosition = this.camera.position.clone(),
      fromTarget = this.controls.target.clone();
    this.play("camera", time, (t) => {
      this.camera.position.lerpVectors(fromPosition, position, t);
      this.controls.target.lerpVectors(fromTarget, target, t);
    });
  }

  pick(event: { clientX: number; clientY: number }, object: Object3D) {
    const box = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(
      new Vector2(
        ((event.clientX - box.left) / box.width) * 2 - 1,
        -((event.clientY - box.top) / box.height) * 2 + 1,
      ),
      this.camera,
    );
    return this.ray.intersectObject(object, false)[0] as
      | Intersection
      | undefined;
  }

  // Screen position inside the host, or null behind the camera.
  project(point: Vector3) {
    const p = point.clone().project(this.camera);
    if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return null;
    return {
      x: ((p.x + 1) / 2) * this.host.clientWidth,
      y: ((1 - p.y) / 2) * this.host.clientHeight,
    };
  }

  clear(object: Object3D | null) {
    if (!object) return;
    this.scene.remove(object);
    object.traverse((child) => {
      const mesh = child as Object3D & {
        geometry?: { dispose(): void };
        material?: { dispose(): void } | { dispose(): void }[];
        dispose?: () => void;
      };
      mesh.geometry?.dispose();
      for (const material of [mesh.material ?? []].flat()) material.dispose();
      mesh.dispose?.();
    });
  }

  close() {
    this.closed = true;
    cancelAnimationFrame(this.request);
    this.resize.disconnect();
    this.seen.disconnect();
    document.removeEventListener("visibilitychange", this.wake);
    this.controls.dispose();
    for (const child of [...this.scene.children]) this.clear(child);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
