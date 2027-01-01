import type { RefObject } from "react";

const DEFAULT = 60;
const clamp = (percent: number) => Math.min(74, Math.max(37, percent));

/** The divider between the editor and its output. */
export function Grip({
  split,
  setSplit,
  panel,
}: {
  split: number;
  setSplit: (percent: number) => void;
  panel: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      className="solver-grip"
      tabIndex={0}
      role="separator"
      aria-label="Editor width"
      aria-orientation="vertical"
      aria-valuemin={37}
      aria-valuemax={74}
      aria-valuenow={Math.round(split)}
      title="Drag to resize · double click to reset"
      onDoubleClick={() => setSplit(DEFAULT)}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        const rect = panel.current?.getBoundingClientRect();
        if (rect && e.currentTarget.hasPointerCapture(e.pointerId))
          setSplit(clamp((100 * (e.clientX - rect.left)) / rect.width));
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        setSplit(clamp(split + (e.key === "ArrowLeft" ? -3 : 3)));
      }}
    />
  );
}
