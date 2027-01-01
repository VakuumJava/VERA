import { indexing } from "../lib/navigation";
import {
  hasArrayChecks,
  type Draft,
  type Fragment,
  type Inverse,
} from "../lib/solver";
import type { BinaryInfo } from "../lib/types";
import { examples } from "./examples";

const isExample = ({ source, target, origin }: Fragment) =>
  source === examples.indexed.source &&
  target === examples.indexed.target &&
  origin === examples.indexed.origin;

/** Applies an edit. Changed code no longer stands for its place in the listing,
 *  and an output that belonged to another kind of fragment goes away. */
export function editFragment(
  current: Fragment,
  next: Partial<Fragment>,
): Fragment {
  const updated: Fragment = {
    ...current,
    ...next,
    fromStdout: current.fromStdout && next.target === undefined,
  };
  if (next.source === undefined || next.source === current.source)
    return updated;
  updated.reference = "manual";
  const indexed = hasArrayChecks(next.source);
  const otherKind =
    indexed !== hasArrayChecks(current.source) ||
    (indexed && current.mode === "assembly");
  if (!otherKind && !isExample(current)) return updated;
  Object.assign(updated, {
    target: "",
    key: "",
    swapArrays: false,
    fromStdout: false,
  });
  if (indexed) {
    updated.mode = "bytes";
    updated.language = "c";
    if (!current.listing && current.origin.startsWith("Example"))
      updated.origin = "New fragment";
  }
  return updated;
}

export const emptied = (fragment: Fragment): Fragment => ({
  ...fragment,
  origin: "New fragment",
  listing: undefined,
  language: undefined,
  source: "",
  startLine: 1,
  target: "",
  fromStdout: false,
  swapArrays: false,
  reference: undefined,
  key: "",
});

/** Where the service may read the bytes of a compared array, if anywhere. */
function originOf({ reference, target, listing }: Fragment) {
  if (reference === "manual" || target.trim()) return;
  if (reference) return { binary_id: reference.binaryId };
  if (listing?.pane === "decompiler")
    return {
      binary_id: listing.binaryId,
      function_address: listing.functionAddress,
      start_column: listing.range.startColumn,
    };
}

export function inverseRequest(
  fragment: Fragment,
  indexed: boolean,
  keyed: boolean,
) {
  const target = fragment.target.trim();
  return {
    mode: fragment.mode,
    width: fragment.width,
    start_line: fragment.startLine,
    architecture: fragment.architecture,
    source: fragment.source,
    language: fragment.language,
    origin: originOf(fragment),
    swap_arrays: indexed && !!fragment.swapArrays,
    target: target || null,
    key_hex: (keyed && target && fragment.key.trim()) || null,
  };
}

/** The generated Python as a new editor tab, with what is needed to run it. */
export function inverseDraft(
  result: Inverse,
  fragment: Fragment,
  binary?: BinaryInfo,
): Draft {
  const { listing } = fragment;
  const readable =
    !result.target &&
    binary &&
    !indexing(binary) &&
    (!listing || listing.binaryId === binary.id);
  return {
    name: "inverse.py",
    language: "python",
    source: result.code,
    stdin: result.target ?? "",
    referenceInput: result.permutation
      ? {
          name: result.output_name,
          bytes: result.permutation.order.length,
          source: result.code,
          lookup: readable
            ? {
                binaryId: binary.id,
                fragment: fragment.source,
                language: fragment.language,
                startLine: fragment.startLine,
                swapArrays: !!fragment.swapArrays,
              }
            : undefined,
        }
      : undefined,
    key: result.requires_key ? fragment.key : undefined,
    expected:
      result.verified && result.value !== null
        ? { mode: result.width ? "text" : "hex", value: result.value }
        : undefined,
  };
}
