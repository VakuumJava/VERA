import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFunctionAt, useFunctions } from "../lib/queries";
import { canonicalAddress } from "../lib/api";
import { dialogOpen } from "../lib/shortcuts";
import type { Address } from "../lib/types";

const rows = 11;

// A preview of any function mentioned on screen. Elements opt in with
// data-peek="0x…". It is a pointer shortcut: the same function opens from the
// element itself, so nothing here is reachable only by hovering.
export function Peek() {
  const [at, setAt] = useState<{ address: Address; rect: DOMRect } | null>(
    null,
  );
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      current = null;
      setAt(null);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons) return;
      const target = event.target as Element;
      if (card.current?.contains(target)) {
        clearTimeout(timer);
        return;
      }
      const element = target.closest?.("[data-peek]") ?? null;
      if (element === current) return;
      clearTimeout(timer);
      current = element;
      const address = canonicalAddress(
        element?.getAttribute("data-peek") ?? "",
      );
      if (!element || !address) {
        timer = setTimeout(() => setAt(null), 140);
        return;
      }
      timer = setTimeout(() => {
        if (element.isConnected && !dialogOpen())
          setAt({ address, rect: element.getBoundingClientRect() });
      }, 420);
    };
    document.addEventListener("pointerover", over);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, []);
  if (!at) return null;
  return createPortal(
    <Card key={at.address} {...at} root={card} />,
    document.body,
  );
}

function Card({
  address,
  rect,
  root,
}: {
  address: Address;
  rect: DOMRect;
  root: React.RefObject<HTMLDivElement | null>;
}) {
  const info = useFunctions().data?.find((f) => f.address === address);
  const fn = useFunctionAt(info?.external ? null : address);
  const [style, setStyle] = useState<React.CSSProperties>({
    visibility: "hidden",
  });
  useLayoutEffect(() => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    const below = rect.bottom + 8 + box.height < window.innerHeight - 8;
    setStyle({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - box.width - 8)),
      top: below ? rect.bottom + 8 : Math.max(8, rect.top - box.height - 8),
      transformOrigin: below ? "20% 0" : "20% 100%",
    });
  }, [fn.data, info, rect, root]);
  const source = (fn.data?.pseudocode ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const calls = new Set(
    fn.data?.operations.flatMap((o) => (o.callee ? [o.callee.address] : [])),
  ).size;
  return (
    <div className="peek" ref={root} style={style} aria-hidden="true">
      <header>
        <strong>{info?.name ?? fn.data?.name ?? address}</strong>
        <code>{address}</code>
      </header>
      {info?.external ? (
        <p>Imported. This file has no body for it.</p>
      ) : fn.isError ? (
        <p>{fn.error.message}</p>
      ) : !fn.data ? (
        <div className="peek-wait">
          <i />
          <i />
          <i />
        </div>
      ) : (
        <>
          <pre>
            {source.slice(0, rows).join("\n")}
            {source.length > rows && (
              <span>{`\n… ${source.length - rows} more lines`}</span>
            )}
          </pre>
          <footer>
            <span>{fn.data.instructions.length} instructions</span>
            <span>
              {fn.data.cfg.nodes.length}{" "}
              {fn.data.cfg.nodes.length === 1 ? "block" : "blocks"}
            </span>
            <span>
              {calls} {calls === 1 ? "callee" : "callees"}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
