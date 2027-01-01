import { CallView } from "./CallView";
import { DataView } from "./DataView";
import { FlowView } from "./FlowView";

export function GraphPane({
  kind = "cfg",
}: {
  kind?: "cfg" | "data" | "calls";
}) {
  if (kind === "calls") return <CallView />;
  if (kind === "data") return <DataView />;
  return <FlowView />;
}
