import type { FunctionDetail, Xref } from "./types";

// The call made by each instruction, from IDA cross references.
export function callTargets(fn: FunctionDetail) {
  return new Map(
    fn.xrefs
      .filter(
        (x) =>
          x.direction === "outgoing" &&
          /CALL/.test(x.type) &&
          x.to !== fn.address,
      )
      .map((x) => [x.from, { address: x.to, name: x.name }]),
  );
}

// Execution falling into the next instruction is not a reference a person
// looks for. IDA reports one for nearly every address.
export const isReference = (xref: Xref) => xref.type !== "FALL_THROUGH";
