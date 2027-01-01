import { useEffect, useRef, useState } from "react";
import { Stage } from "./stage";

export function useStage() {
  const host = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!host.current || failed) return;
    let next: Stage;
    try {
      next = new Stage(host.current, () => {
        setStage(null);
        setFailed(true);
      });
    } catch {
      setFailed(true);
      return;
    }
    setStage(next);
    return () => {
      setStage(null);
      next.close();
    };
  }, [failed]);
  return { host, stage, failed, retry: () => setFailed(false) };
}

// A press that turned into an orbit is not a click.
export function useClick(
  pick: (event: React.PointerEvent) => void,
): Pick<
  React.DOMAttributes<HTMLElement>,
  "onPointerDownCapture" | "onPointerUpCapture"
> {
  const down = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDownCapture: (e) => {
      down.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    },
    onPointerUpCapture: (e) => {
      const start = down.current;
      down.current = null;
      if (
        start &&
        (e.target as Element).tagName === "CANVAS" &&
        Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5
      )
        pick(e);
    },
  };
}
