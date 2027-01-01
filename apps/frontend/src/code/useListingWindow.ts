import { useLayoutEffect, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

// Keep small listings intact for browser text selection. Long listings retain
// their natural row height and original line indexes even when code wraps.
export function useListingWindow<T extends HTMLElement>(
  root: RefObject<HTMLDivElement | null>,
  count: number,
  selected: number,
  estimatedHeight: number,
  top = 0,
) {
  const enabled = count > 200;
  const virtual = useVirtualizer<HTMLDivElement, T>({
    enabled,
    count,
    estimateSize: () => estimatedHeight,
    getScrollElement: () => root.current,
    overscan: 12,
    useAnimationFrameWithResizeObserver: true,
    // Rounding each row to an integer can clip the last line by several
    // pixels. This is visible on wrapped Raw P-code and fractional line heights.
    measureElement: (element, entry) =>
      entry?.borderBoxSize?.[0]?.blockSize ??
      element.getBoundingClientRect().height,
    // The sticky table header / editor inset is real layout above row 0.
    // Include it in offsets in both directions, but only render it once.
    paddingStart: top,
    scrollPaddingStart: top,
    paddingEnd: 8,
    scrollPaddingEnd: 8,
  });
  const rows = enabled ? virtual.getVirtualItems() : [];
  const mounted = rows.length > 0;
  useLayoutEffect(() => {
    if (enabled) virtual.measure();
  }, [virtual, count, estimatedHeight, enabled]);
  useLayoutEffect(() => {
    if (!mounted || selected < 0) return;
    if (virtual.getOffsetForIndex(selected, "auto")?.[1] === "auto") return;
    if (!root.current?.clientHeight) return;
    // The first render may only have a spacer. Wait until real rows have
    // registered their heights so a jump also works for wrapped, variable-
    // height instructions. Scrolling the list must not retrigger the jump.
    const frame = requestAnimationFrame(() =>
      virtual.scrollToIndex(selected, { align: "auto" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [mounted, selected, virtual, root, count, top]);
  const begin = rows[0]?.index ?? 0;
  const end = enabled ? (rows.at(-1)?.index ?? -1) + 1 : count;
  return {
    begin,
    end,
    before: rows[0] ? Math.max(0, rows[0].start - top) : 0,
    after: enabled
      ? Math.max(0, virtual.getTotalSize() - (rows.at(-1)?.end ?? 0))
      : 0,
    measure: enabled ? virtual.measureElement : undefined,
  };
}
