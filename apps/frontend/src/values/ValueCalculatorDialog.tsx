import type { CalculationResult } from "../lib/types";
import { Modal } from "../ui/Common";
import { api } from "../lib/api";
import { useFunction } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { ScalarCalculator } from "./ScalarCalculator";
import { samplePreview } from "./values";

/** Lives outside the dock, so a viewport change cannot discard its inputs or
 *  an active request. */
export function ValueCalculatorDialog() {
  const { binaryId, inspection, set, mode, showPane, preview } = useWorkspace();
  const fn = useFunction().data;
  if (!inspection?.calculator || !inspection.valueId || !fn || !binaryId)
    return null;
  const key = inspection.valueId;
  const name = inspection.label || inspection.token?.text || "Integer value";
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open)
          set({ inspection: { ...inspection, calculator: undefined } });
      }}
      title={
        (inspection.calculator === "solve" ? "Solve" : "Calculate") +
        " · " +
        name
      }
      description={
        fn.name + " · " + (fn.values[key]?.expression || "Integer expression")
      }
    >
      <ScalarCalculator
        key={key}
        valueId={key}
        program={fn}
        startSolving={inspection.calculator === "solve"}
        defaultInputs={preview?.values}
        onPreview={(sample, args) => {
          set({
            inspection: { ...inspection, calculator: undefined },
            preview: samplePreview(sample, args),
            mode: mode === "C99" ? "C99" : "READ",
          });
          showPane("decompiler");
        }}
        calculate={(request, signal) =>
          api<CalculationResult>(
            `/binaries/${binaryId}/functions/${fn.address}/value`,
            { method: "POST", body: JSON.stringify(request), signal },
          )
        }
      />
    </Modal>
  );
}
