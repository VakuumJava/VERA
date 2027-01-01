import { Vector3 } from "three";
import type { SpaceNode } from "./layout";
import type { Stage } from "./stage";

const point = new Vector3();

/** Puts each name above its ball. The first names are the most relevant, so a
 * later one that would overlap them is hidden. */
export function placeLabels(
  stage: Stage,
  labels: Iterable<Element>,
  nodeOf: (id?: string) => SpaceNode | undefined,
) {
  const taken: { x: number; y: number; width: number }[] = [];
  for (const label of labels as Iterable<HTMLElement>) {
    const node = nodeOf(label.dataset.id);
    if (!node) continue;
    const at = stage.project(
      point.set(node.x, node.y + node.radius + 0.55, node.z),
    );
    const width = label.offsetWidth;
    const free =
      at &&
      !taken.some(
        (other) =>
          Math.abs(other.x - at.x) < (other.width + width) / 2 + 4 &&
          Math.abs(other.y - at.y) < 19,
      );
    label.style.opacity = free ? "1" : "0";
    if (!free) continue;
    taken.push({ ...at, width });
    label.style.transform = `translate(-50%, -100%) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
  }
}
