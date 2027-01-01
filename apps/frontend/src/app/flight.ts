import { animate, useAppearance } from "../lib/appearance";
import { about } from "../lib/about";
import "./flight.css";

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => {
  const x = clamp(v);
  return x * x * (3 - 2 * x);
};
const { sin, cos, PI } = Math;
type Pen = CanvasRenderingContext2D;
const mask = new Image();
mask.src = "/stryx.svg";

// Articulated shoulder, elbow and wrist in model space. The outer flight
// feathers trail the wrist and flex on the upstroke. Project each tip from
// depth before drawing the overlapping vane and shaft.
function wing(
  c: Pen,
  side: number,
  phase: number,
  amplitude: number,
  bank: number,
) {
  const draw = (path: Path2D, fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    c.fill(path);
  };
  c.save();
  c.scale(side, 1);
  const shoulder = -0.17 + 0.75 * amplitude * sin(phase) + side * bank * 0.24;
  const wrist = -0.33 + 0.86 * amplitude * sin(phase - 0.69);
  const elbowX = 52 + 155 * cos(shoulder),
    elbowY = -4 + 155 * sin(shoulder);
  const handX = elbowX + 89 * cos(wrist),
    handY = elbowY + 89 * sin(wrist);
  const fan = -0.45 + amplitude * (0.76 * sin(phase - 1.06) + 0.08);
  const joint = (x: number, y: number, z: number) => {
    const depth = z + side * x * bank;
    const zoom = 980 / (980 - depth);
    return [x * zoom, (y - depth * 0.13) * zoom];
  };
  const [ex, ey] = joint(elbowX, elbowY, -12);
  const [hx, hy] = joint(handX, handY, 13);
  const metal = c.createLinearGradient(50, 0, hx, hy);
  metal.addColorStop(0, "#303843");
  metal.addColorStop(0.5, "#0d121d");
  metal.addColorStop(1, "#545967");
  draw(
    new Path2D(
      `M28 -2 Q${ex} ${ey - 28} ${hx + 23} ${hy} L${hx - 18} ${hy + 66} Q${ex} ${ey + 100} 49 62 Z`,
    ),
    metal,
  );
  for (let layer = 0; layer < 3; layer++) {
    const n = [19, 17, 14][layer];
    const len = [1, 0.74, 0.43][layer];
    for (let i = n - 1; i >= 0; i--) {
      const t = i / (n - 1);
      const primary = clamp((t - 0.49) / 0.51);
      const along = Math.min(1, t * 1.67);
      const baseX = 40 + along * (elbowX - 40) + primary * (handX - elbowX);
      const baseY = along * elbowY + primary * (handY - elbowY) - 9;
      const sweep = fan + 1.73 * (1 - primary ** 1.3) - 0.37 * (1 - along);
      const angle =
        i < 0.49 * (n - 1)
          ? 1.26 + shoulder * 0.61
          : sweep + 0.26 * (1 - primary) * amplitude;
      const length = (97 + 24 * sin(t * PI) + 82 * primary ** 3) * len;
      const [x, y] = joint(baseX, baseY, 5);
      const [tx, ty] = joint(
        baseX + length * cos(angle),
        baseY + length * sin(angle) + 5,
        -length * 0.53 * (1 - primary) + 14 * primary,
      );
      const l = Math.hypot(tx - x, ty - y);
      const w = (20 + 9 * sin(PI * t)) * (1 - layer * 0.12);
      const curl =
        length * (0.134 + amplitude * 0.1 * sin(phase - 0.8)) * (0.5 + primary);
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(ty - y, tx - x));
      const quill = new Path2D(
        `M-14 ${w * 0.45} Q${l * 0.6} ${w + curl} ${l} 0 Q${l * 0.47} ${-w + curl} -10 ${-w * 0.58}Z`,
      );
      const g = c.createLinearGradient(0, -w, l, w);
      const dark = i % 2 === 0;
      g.addColorStop(0, layer === 2 ? "#a8abb0" : "#171b26");
      g.addColorStop(
        0.6,
        layer === 2
          ? dark
            ? "#e5e2da"
            : "#bdbfc4"
          : layer === 1
            ? dark
              ? "#83838a"
              : "#5c616f"
            : dark
              ? "#393e50"
              : "#252e40",
      );
      g.addColorStop(
        1,
        layer === 2
          ? "#faf6ed"
          : layer === 1
            ? "#dcdad3"
            : primary > 0.5
              ? "#e6e4dd"
              : "#b2b6c1",
      );
      draw(quill, g);
      draw(
        new Path2D(
          `M-10 0 Q${l * 0.58} ${curl} ${l} 0 Q${l * 0.6} ${w + curl} -14 ${w * 0.45}Z`,
        ),
        layer === 2 ? "#30374354" : "#090f1b89",
      );
      if (layer === 0 && primary > 0.3) {
        draw(
          new Path2D(
            `M${l * 0.53} ${curl * 0.48} Q${l * 0.82} ${curl * 0.5} ${l} 0 L${l * 0.73} ${curl * 0.53 + 4}Z`,
          ),
          "#fff9ec77",
        );
      }
      c.restore();
    }
  }
  const edge = new Path2D(
    `M35 0 Q${ex - 3} ${ey - 44} ${hx} ${hy - 12} Q${hx - 34} ${hy + 8} ${ex - 30} ${ey + 4} L${ex} ${ey - 8} Q136 ${ey * 0.57 + 7} 45 37 Z`,
  );
  draw(edge, metal);
  c.strokeStyle = "#ffe9dcc0";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(49, -4);
  c.quadraticCurveTo(ex - 3, ey - 44, hx, hy - 12);
  c.stroke();
  c.restore();
}

function owl(c: Pen, seconds: number) {
  const inFlight = 1 - ease((seconds - 0.66) / 0.74);
  const phase = seconds * PI * 3.6 - 0.65;
  const advance = ease((seconds + 0.04) / 1.19);
  const bank = sin(seconds * 4.4 + 0.8) * 0.28 * inFlight;
  const scale =
    0.13 +
    0.87 * advance +
    0.038 * Math.sin(PI * ease((seconds - 0.76) / 0.77));
  c.save();
  c.translate(
    500 - 103 * inFlight * cos(seconds * 3.5),
    271 - 70 * (1 - advance) - 13 * inFlight * sin(phase - 0.55),
  );
  c.scale(scale, scale);
  c.rotate(bank * 0.56);
  wing(c, 1, phase, inFlight, bank);
  wing(c, -1, phase, inFlight, bank);
  // The breast and tucked tail stay below the face as the wings rise.
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    c.fillStyle = "#0c101b";
    c.fill(new Path2D("M-1 6L62 -9Q96 46 48 91L51 79 0 121Z"));
    for (let i = 0; i < 4; i++) {
      const y = 95 - i * 14,
        x = 46 + i * 8;
      c.fillStyle = ["#676e79", "#2b303d", "#aaa7a6", "#f5f3e9"][i];
      c.fill(
        new Path2D(
          `M0 ${y + 6} Q${x - 26} ${y - 33} ${x} ${y - 52} L${x - 9} ${y - 32} ${x + 5} ${y - 45} Q${x} ${y - 22} 0 ${y + 19}Z`,
        ),
      );
    }
    c.restore();
  }
  c.rotate(-bank * 0.49);
  if (mask.complete && mask.naturalWidth) c.drawImage(mask, -89, -91, 178, 168);
  c.restore();
}

let ready = false;
let remove: (() => void) | undefined;
let depart: (() => void) | undefined;
export function finishFlight() {
  ready = true;
  depart?.();
}

export function flight(replay = false) {
  remove?.();
  if (!replay && !useAppearance.getState().flight) return;
  const motion = animate();
  if (!motion && ready && !replay) return;
  const stage = document.createElement("div");
  stage.className = "flight-stage";
  stage.setAttribute("aria-hidden", "true");
  stage.innerHTML = `<div class="flight-night"><div class="flight-sky"></div><div class="flight-moon"></div></div>
    <div class="flight-center">
      <canvas width="1400" height="840"></canvas>
      <div class="flight-name"><img alt="" src="/wordmark.svg"/></div>
    </div>
    <div class="flight-caption"><i></i><span>Opening workspace</span><i></i></div>`;
  document.body.append(stage);
  const canvas = stage.querySelector("canvas")!;
  const context = canvas.getContext("2d");
  const label = stage.querySelector(".flight-caption span")!;
  const clock = performance.now();
  let frame = 0,
    timer = 0,
    closed = false,
    skipped = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    window.removeEventListener("pointerdown", skip, true);
    window.removeEventListener("keydown", skip, true);
    window.removeEventListener("wheel", skip, true);
    mask.removeEventListener("load", late);
    stage.remove();
    depart = undefined;
    remove = undefined;
  };
  function skip() {
    skipped = true;
    if (ready) close();
  }
  function render(seconds: number) {
    if (!context) return;
    context.setTransform(1.4, 0, 0, 1.4, 0, 0);
    context.clearRect(0, 0, 1000, 600);
    owl(context, seconds);
  }
  function late() {
    if (!closed) render(motion ? (performance.now() - clock) / 1000 : 2);
  }
  mask.addEventListener("load", late);
  function tick(now: number) {
    const t = (now - clock) / 1000;
    render(t);
    if (t < 1.45) frame = requestAnimationFrame(tick);
  }
  if (motion) frame = requestAnimationFrame(tick);
  else {
    stage.classList.add("flight-still");
    render(2);
  }
  window.addEventListener("pointerdown", skip, true);
  window.addEventListener("keydown", skip, true);
  window.addEventListener("wheel", skip, { capture: true, passive: true });
  remove = close;
  depart = () => {
    if (closed) return;
    label.textContent = `Reverse engineering · Made by ${about.author}`;
    clearTimeout(timer);
    if (skipped || (!motion && !replay)) {
      close();
      return;
    }
    const duration = motion ? (replay ? 2380 : 1600) : 1550;
    timer = window.setTimeout(
      () => {
        if (!motion) {
          close();
          return;
        }
        const target = document
          .querySelector(".flight-trigger")
          ?.getBoundingClientRect();
        if (target) {
          const rect = canvas.getBoundingClientRect();
          stage.style.setProperty(
            "--fx",
            target.left + target.width / 2 - rect.left - rect.width / 2 + "px",
          );
          stage.style.setProperty(
            "--fy",
            target.top +
              target.height / 2 -
              rect.top -
              rect.height * 0.45 +
              "px",
          );
        }
        stage.classList.add("flight-away");
        timer = window.setTimeout(close, 460);
      },
      Math.max(0, duration - (performance.now() - clock)),
    );
  };
  if (ready) depart();
}

export function cancelFlight() {
  remove?.();
}
