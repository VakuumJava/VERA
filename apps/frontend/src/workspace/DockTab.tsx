import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { Actions, type Model, type TabNode } from "flexlayout-react";
import { Compass, ScanEye } from "lucide-react";
import { slideMark } from "../lib/motion";

const icons: Record<string, typeof Compass> = {
  explorer: Compass,
  inspector: ScanEye,
};

/** Puts the focus on the visible label of a tab. A hidden copy may exist. */
function focusTab(id: string) {
  const labels = document.querySelectorAll<HTMLElement>("[data-tab-id]");
  [...labels]
    .find((tab) => tab.dataset.tabId === id && tab.offsetWidth > 0)
    ?.focus();
}

/** The label of a docked tab. The arrow keys move between its neighbours. */
export function DockTab({ node, model }: { node: TabNode; model: Model }) {
  const id = node.getId();
  const Icon = icons[id];
  const select = (tab: string) => model.doAction(Actions.selectTab(tab));
  const move = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const tabs =
      node
        .getParent()
        ?.getChildren()
        .map((n) => n.getId()) ?? [];
    const next = tabs.at((tabs.indexOf(id) + step) % tabs.length);
    if (!next) return;
    select(next);
    requestAnimationFrame(() => focusTab(next));
  };
  return (
    <button
      ref={(element) => {
        // flexlayout keeps a second copy to measure the tab.
        if (!element?.closest(".flexlayout__tab_button_stamp")) return;
        element.tabIndex = -1;
        element.setAttribute("aria-hidden", "true");
      }}
      className="dock-tab-label"
      data-tab-id={id}
      role="tab"
      aria-selected={node.isSelected()}
      onClick={() => select(id)}
      onKeyDown={move}
    >
      {Icon && <Icon size={16} />}
      {node.getName()}
      <TabMark selected={node.isSelected()} />
    </button>
  );
}

/** Slides the underline from the tab that was selected before. */
function TabMark({ selected }: { selected: boolean }) {
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!selected) return;
    const tab = mark.current?.closest(".flexlayout__tab_button");
    slideMark(tab?.parentElement, tab, "::after", true);
  }, [selected]);
  return <i ref={mark} hidden />;
}
