// READ and the caller excerpt are independent scroll areas. A caller can
// arrive after the initial selection and take space from the current line.
// Follow reflow, leaving manual scrolling alone between size changes.
export function revealSourceLine(
  pane: HTMLElement | null,
  rowSelector: string,
  tokenSelector: string,
) {
  const row = pane?.querySelector<HTMLElement>(rowSelector);
  if (!pane || !row) return;
  const align = () => {
    const view = pane.getBoundingClientRect();
    if (!view.height || !row.isConnected) return;
    const line = row.getBoundingClientRect();
    // A wrapped expression can be taller than the entire preview.
    const bounds =
      line.height > view.height
        ? (row.querySelector(tokenSelector)?.getBoundingClientRect() ?? line)
        : line;
    if (bounds.top >= view.top && bounds.bottom <= view.bottom) return;
    pane.scrollTop +=
      bounds.top - view.top - Math.max(0, view.height - bounds.height) / 2;
  };
  align();
  const observer = new ResizeObserver(align);
  observer.observe(pane);
  observer.observe(row);
  return () => observer.disconnect();
}
