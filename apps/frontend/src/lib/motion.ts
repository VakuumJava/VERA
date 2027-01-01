import { animate } from "./appearance";

interface Mark {
  x: number;
  y: number;
  width: number;
}
const marks = new WeakMap<Element, Mark>();

// The active marker travels from the previous choice to the new one, so the eye
// keeps its place in a row of nine tabs. It needs no extra element: the marker
// stays a pseudo-element of the chosen button.
export function slideMark(
  strip: Element | null | undefined,
  item: Element | null | undefined,
  pseudoElement: "::before" | "::after",
  stretch = false,
) {
  if (!strip || !item) return;
  const box = item.getBoundingClientRect(),
    frame = strip.getBoundingClientRect();
  if (!box.width) return;
  const now = {
    x: box.left - frame.left,
    y: box.top - frame.top,
    width: box.width,
  };
  const before = marks.get(strip);
  marks.set(strip, now);
  if (!before || !animate()) return;
  const dx = before.x - now.x,
    dy = before.y - now.y;
  if (!dx && !dy) return;
  const scale = stretch ? ` scaleX(${before.width / now.width})` : "";
  item.animate(
    [
      { transform: `translate(${dx}px, ${dy}px)${scale}` },
      { transform: "none" },
    ],
    { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement },
  );
}
