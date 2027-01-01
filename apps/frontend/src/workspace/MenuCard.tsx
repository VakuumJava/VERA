import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type MenuItem, useMenu } from "../lib/menu";
import { colors } from "../edits/annotations";

/** The open menu. Arrow keys move, Enter runs, Escape closes. */
export function MenuCard() {
  const menu = useMenu((s) => s.menu)!;
  const close = useMenu((s) => s.close);
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef(document.activeElement);
  const [style, setStyle] = useState<React.CSSProperties>({
    visibility: "hidden",
  });
  useLayoutEffect(() => {
    const box = root.current!.getBoundingClientRect();
    const left = Math.max(8, Math.min(menu.x, innerWidth - box.width - 8));
    const below = menu.y + box.height < innerHeight - 8;
    const top = below
      ? menu.y
      : Math.max(
          8,
          Math.min(menu.y - box.height, innerHeight - box.height - 8),
        );
    setStyle({
      left,
      top,
      transformOrigin: `${menu.x - left}px ${below ? "0" : "100%"}`,
    });
  }, [menu]);
  // A hidden element cannot take the focus, so this waits for the position.
  const placed = style.visibility === undefined;
  useLayoutEffect(() => {
    if (placed) root.current!.focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => {
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, { capture: true, passive: true });
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [close]);
  const leave = () => {
    close();
    (origin.current as HTMLElement | null)?.focus?.({ preventScroll: true });
  };
  const run = (item: MenuItem) => {
    leave();
    item.run();
  };
  return (
    <div
      ref={root}
      role="menu"
      tabIndex={-1}
      aria-label={`Actions for ${menu.title}`}
      className="context-menu"
      style={style}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const buttons = [
          ...root.current!.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        ];
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const swatch = document.activeElement?.closest(".menu-colors");
        const move: Record<string, number> = {
          ArrowDown: at + 1,
          ArrowUp: at < 0 ? buttons.length - 1 : at - 1,
          Home: 0,
          End: buttons.length - 1,
          ...(swatch ? { ArrowRight: at + 1, ArrowLeft: at - 1 } : {}),
        };
        if (e.key in move) {
          e.preventDefault();
          buttons[(move[e.key] + buttons.length) % buttons.length]?.focus();
        } else if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          leave();
        }
        // The menu owns the keyboard while it is open.
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
      }}
    >
      <header>
        <strong>{menu.title}</strong>
        {menu.detail && <code>{menu.detail}</code>}
      </header>
      {menu.entries.map((entry, i) =>
        entry === "line" ? (
          <hr key={i} />
        ) : "mark" in entry ? (
          <div className="menu-colors" role="group" aria-label="Colour" key={i}>
            {colors.map((color) => (
              <button
                key={color.id}
                role="menuitemradio"
                aria-checked={entry.color === color.id}
                aria-label={color.label}
                title={
                  entry.color === color.id
                    ? `${color.label} · select again to remove`
                    : color.label
                }
                data-mark={color.id}
                onClick={() => {
                  leave();
                  entry.choose(entry.color === color.id ? null : color.id);
                }}
              />
            ))}
          </div>
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => run(entry)}
          >
            {entry.icon && <entry.icon size={15} />}
            <span>{entry.label}</span>
            {entry.keys && <kbd>{entry.keys}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
