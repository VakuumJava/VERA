import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export const HEAD = 28;
const HEIGHT = 23,
  // A browser element cannot be tall enough for a 128 MiB file. The list
  // shows a moving window of rows instead of compressing the scrollbar.
  WINDOW = 262_144;

type Align = "auto" | "center";

/** The rows on screen. `first` is the file row at the top of the window. */
export function useRowWindow(rows: number) {
  const scroller = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const [target, setTarget] = useState<{ row: number; align: Align }>();
  const list = useVirtualizer({
    count: Math.min(WINDOW, rows - first),
    getScrollElement: () => scroller.current,
    estimateSize: () => HEIGHT,
    overscan: 14,
    paddingStart: HEAD,
    scrollPaddingStart: HEAD,
    paddingEnd: 10,
  });

  const reveal = useCallback(
    (row: number, align: Align) => {
      setTarget({ row, align });
      setFirst((current) =>
        row >= current && row < current + WINDOW
          ? current
          : Math.max(0, Math.min(rows - WINDOW, row - WINDOW / 2)),
      );
    },
    [rows],
  );
  const placed = useRef<typeof target>(undefined);
  useLayoutEffect(() => {
    if (!target || placed.current === target) return;
    const place = () => {
      const element = scroller.current;
      if (!element?.clientHeight) return false;
      placed.current = target;
      const index = target.row - first;
      const from = Math.floor((element.scrollTop - 4) / HEIGHT),
        shown = Math.floor((element.clientHeight - HEAD) / HEIGHT);
      const visible = index > from && index < from + shown - 1;
      if (target.align !== "center" || !visible)
        list.scrollToIndex(index, { align: target.align });
      return true;
    };
    if (place()) return;
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [target, first, list]);

  // The window slides only near its ends, and the scroll position moves with
  // it, so the bytes under the pointer stay where they are.
  useEffect(() => {
    const element = scroller.current;
    if (!element || rows <= WINDOW) return;
    const slide = () => {
      const row = element.scrollTop / HEIGHT;
      const step = WINDOW / 2;
      let next = first;
      if (row > WINDOW - 4000) next = Math.min(rows - WINDOW, first + step);
      else if (row < 4000) next = Math.max(0, first - step);
      if (next === first) return;
      element.scrollTop -= (next - first) * HEIGHT;
      setFirst(next);
    };
    element.addEventListener("scroll", slide, { passive: true });
    return () => element.removeEventListener("scroll", slide);
  }, [first, rows]);

  return {
    scroller,
    first,
    items: list.getVirtualItems(),
    height: list.getTotalSize(),
    reveal,
    /** Rows that Page Up and Page Down move over. */
    page: () =>
      Math.max(
        1,
        Math.floor(((scroller.current?.clientHeight ?? 0) - HEAD) / HEIGHT) - 1,
      ),
  };
}
