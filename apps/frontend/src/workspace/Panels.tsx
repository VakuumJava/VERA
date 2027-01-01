import { useEffect, useRef, useState } from "react";
import { Actions, Layout, Model, type TabNode } from "flexlayout-react";
import { useShallow } from "zustand/react/shallow";
import { useWorkspace } from "../lib/store";
import { arrangement } from "./arrange";
import { DockTab } from "./DockTab";
import { MobilePanels } from "./MobilePanels";
import { useLayoutModel } from "./useLayoutModel";
import { heavy, PanelContent } from "./views";

const narrow = window.matchMedia("(max-width:900px)");
function useNarrow() {
  const [matches, setMatches] = useState(narrow.matches);
  useEffect(() => {
    const changed = () => setMatches(narrow.matches);
    narrow.addEventListener("change", changed);
    return () => narrow.removeEventListener("change", changed);
  }, []);
  return matches;
}

/** The docked panels, and what brings one of them to the front. */
export function Panels() {
  const { binaryId, functionAddress, paneRequest, slice, arrange } =
    useWorkspace(
      useShallow((s) => ({
        binaryId: s.binaryId,
        functionAddress: s.functionAddress,
        paneRequest: s.paneRequest,
        slice: s.slice,
        arrange: s.arrange,
      })),
    );
  const mobile = useNarrow();
  const [mobileView, setMobileView] = useState("overview");
  const { model, save, replace } = useLayoutModel();
  const show = (tab: string) => {
    model.doAction(Actions.selectTab(tab));
    setMobileView(tab);
  };

  const shown = useRef<{
    binary: string | null;
    address: string | null;
    model: Model | null;
  }>({ binary: binaryId, address: null, model: null });
  useEffect(() => {
    if (!arrange) return;
    const next = Model.fromJson(arrangement(arrange));
    // The new arrangement already selects its own tabs.
    shown.current.model = next;
    shown.current.address = functionAddress;
    useWorkspace.setState({ arrange: null, paneRequest: null });
    replace(next);
  }, [arrange]);
  useEffect(() => {
    const { paneRequest: request } = useWorkspace.getState();
    const before = shown.current;
    const newLayout = before.model !== model;
    if (functionAddress && (before.address !== functionAddress || newLayout)) {
      before.address = functionAddress;
      show(request?.pane === "pcode" ? "pcode" : "decompiler");
    } else if (!functionAddress && newLayout && !request) show("overview");
    before.model = model;
  }, [functionAddress, model]);
  useEffect(() => {
    if (shown.current.binary === binaryId) return;
    shown.current.binary = binaryId;
    shown.current.address = null;
    show("overview");
  }, [binaryId, model]);
  useEffect(() => {
    if (slice) show("decompiler");
  }, [slice, model]);
  useEffect(() => {
    const target = paneRequest && model.getNodeById(paneRequest.pane);
    if (!target) return;
    const maximized = model.getMaximizedTabset();
    if (maximized && maximized !== target.getParent())
      model.doAction(Actions.maximizeToggle(maximized.getId()));
    if (!(target as TabNode).isSelected())
      model.doAction(Actions.selectTab(paneRequest.pane));
    if (paneRequest.pane !== "inspector") setMobileView(paneRequest.pane);
  }, [model, paneRequest]);
  useEffect(() => {
    // The rectangle flexlayout draws while dragging is not for screen readers.
    document.querySelectorAll(".flexlayout__drag_rect").forEach((element) => {
      element.setAttribute("aria-hidden", "true");
      element.setAttribute("inert", "");
    });
  }, [model, mobile]);

  if (mobile) return <MobilePanels view={mobileView} setView={setMobileView} />;
  return (
    <div className="dock-workspace">
      <Layout
        model={model}
        onRenderTab={(node, values) => {
          values.content = <DockTab node={node} model={model} />;
        }}
        factory={(node) =>
          node.isSelected() || !heavy.has(node.getId()) ? (
            <PanelContent name={node.getComponent() ?? "overview"} />
          ) : null
        }
        onModelChange={(changed, { type }) => {
          if (type !== Actions.SET_ACTIVE_TABSET && type !== Actions.SELECT_TAB)
            save(changed.toJson());
        }}
      />
    </div>
  );
}
