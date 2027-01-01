import type { Pipeline, Transform, TransformKind } from "../lib/types";
import { parsedTable } from "./pipelineValidation";

export const labels: Record<TransformKind, string> = {
  xor: "XOR",
  add: "ADD",
  sub: "SUB",
  not: "NOT",
  rol: "Rotate left",
  ror: "Rotate right",
  reverse: "Reverse buffer",
  permutation: "Permutation",
  lookup: "Lookup table",
};

export const usesTable = (op: TransformKind) =>
  op === "permutation" || op === "lookup";
export const usesConstant = (op: TransformKind) =>
  !usesTable(op) && op !== "not" && op !== "reverse";

/** Tables stay as typed, so an unfinished one can be saved too. */
export const tableText = ({ operations, table_text }: Pipeline) =>
  operations.map((op, i) => table_text?.[i] ?? op.table.join(", "));

type Steps = Pick<Pipeline, "operations" | "table_text">;

export const addStep = (pipeline: Pipeline, op: TransformKind): Steps => ({
  operations: [...pipeline.operations, { op, value: 0, table: [] }],
  table_text: [...tableText(pipeline), ""],
});
export const removeStep = (pipeline: Pipeline, index: number): Steps => ({
  operations: pipeline.operations.filter((_, i) => i !== index),
  table_text: tableText(pipeline).filter((_, i) => i !== index),
});
export const changeStep = (
  pipeline: Pipeline,
  index: number,
  change: Partial<Transform>,
): Steps => ({
  operations: pipeline.operations.map((step, i) =>
    i === index ? { ...step, ...change } : step,
  ),
  table_text: tableText(pipeline),
});
export function moveStep(pipeline: Pipeline, index: number, by: number): Steps {
  const swap = <T>(list: T[]) => {
    const next = [...list];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    return next;
  };
  return {
    operations: swap(pipeline.operations),
    table_text: swap(tableText(pipeline)),
  };
}
export function typeTable(pipeline: Pipeline, index: number, text: string) {
  const table = parsedTable(text);
  const texts = tableText(pipeline);
  texts[index] = text;
  return {
    ...changeStep(pipeline, index, table ? { table } : {}),
    table_text: texts,
  };
}
