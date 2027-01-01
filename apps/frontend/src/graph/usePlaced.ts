import { useEffect, useState } from "react";
import { place, type Box, type Link, type Placed } from "./layout";

// Keeps the previous layout on screen while the next one is computed, so a
// depth change does not flash an empty pane.
export function usePlaced(
  key: string,
  boxes: Box[],
  links: Link[],
  direction: "DOWN" | "RIGHT",
  gap?: number,
  // A layout the caller already has. ELK is not started then.
  ready?: Placed | null,
) {
  const [state, setState] = useState<{
    key: string;
    placed: Placed | null;
    error: string | null;
  }>({ key: "", placed: null, error: null });
  useEffect(() => {
    let active = true;
    if (!boxes.length) return;
    if (ready) {
      setState({ key, placed: ready, error: null });
      return;
    }
    place(boxes, links, direction, gap).then(
      (placed) => active && setState({ key, placed, error: null }),
      (error: unknown) =>
        active && setState({ key, placed: null, error: String(error) }),
    );
    return () => {
      active = false;
    };
  }, [key]);
  return { ...state, busy: state.key !== key && boxes.length > 0 };
}
