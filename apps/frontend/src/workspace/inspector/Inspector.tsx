import { useEffect, useRef } from "react";
import { isReference } from "../../lib/calls";
import { useFunction } from "../../lib/queries";
import { useWorkspace } from "../../lib/store";
import type { FunctionDetail } from "../../lib/types";
import { ErrorState, Loading } from "../../ui/Common";
import { ValueInspector } from "../../values/ValueInspector";
import { ChooseFunction } from "./ChooseFunction";
import { Evidence } from "./Evidence";
import { Notes } from "./Notes";
import { Xrefs } from "./Xrefs";

const tabs = [
  { key: "value", label: "Value", View: ValueInspector },
  { key: "evidence", label: "Evidence", View: Evidence },
  { key: "xref", label: "XREF", View: Xrefs },
  { key: "notes", label: "Notes", View: Notes },
] as const;

/** Everything about the open function that is not its code. */
export function Inspector() {
  const { data: fn, error } = useFunction();
  const open = useWorkspace((s) => s.functionAddress);
  if (!open)
    return (
      <div className="inspector panel-fill">
        <ChooseFunction />
      </div>
    );
  return (
    <div className="inspector panel-fill">
      <Tabs fn={fn} />
      {fn ? (
        <Content fn={fn} />
      ) : error ? (
        <ErrorState error={error} />
      ) : (
        <Loading>Loading context…</Loading>
      )}
    </div>
  );
}

function Tabs({ fn }: { fn?: FunctionDetail }) {
  const current = useWorkspace((s) => s.inspectorTab);
  return (
    <div className="inspector-tabs" role="tablist" aria-label="Inspector view">
      {tabs.map(({ key, label }) => (
        <button
          role="tab"
          key={key}
          aria-selected={current === key}
          onClick={() => useWorkspace.setState({ inspectorTab: key })}
        >
          {label}
          {key === "xref" && fn && (
            <span>{fn.xrefs.filter(isReference).length}</span>
          )}
        </button>
      ))}
    </div>
  );
}

function Content({ fn }: { fn: FunctionDetail }) {
  const tab = useWorkspace((s) => s.inspectorTab);
  const inspection = useWorkspace((s) => s.inspection);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [tab, inspection, fn.address]);
  const { View } = tabs.find(({ key }) => key === tab)!;
  return (
    <div className="scroll-pane inspector-content" ref={pane}>
      <View fn={fn} />
    </div>
  );
}
