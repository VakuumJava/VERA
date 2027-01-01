import { memo, useEffect } from "react";
import { useVariableNames } from "../edits/names";
import { Prompts } from "../edits/Prompts";
import { useWorkspace } from "../lib/store";
import { ValueCalculatorDialog } from "../values/ValueCalculatorDialog";
import { ContextMenu } from "./ContextMenu";
import { Hotkeys } from "./Hotkeys";
import { Navigator } from "./Navigator";
import { Panels } from "./Panels";
import { Peek } from "./Peek";
import { useRecent } from "./recent";

/** The main screen: an address band, the panels and everything above them. */
export const Workspace = memo(function Workspace() {
  useVariableNames();
  const binaryId = useWorkspace((s) => s.binaryId);
  const functionAddress = useWorkspace((s) => s.functionAddress);
  useEffect(() => {
    if (binaryId && functionAddress)
      useRecent.getState().visit(binaryId, functionAddress);
  }, [binaryId, functionAddress]);
  useEffect(() => {
    // The first graph opens faster when its layout engine is ready.
    const timer = setTimeout(
      () => void import("../graph/layout").then((m) => m.warmLayout()),
      1200,
    );
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <div className="workspace-frame">
        <Navigator />
        <Panels />
      </div>
      <ValueCalculatorDialog />
      <Hotkeys />
      <Prompts />
      <Peek />
      <ContextMenu />
    </>
  );
});
