import { ArrowLeft, FileBox, FileCode2, RotateCcw, X } from "lucide-react";
import type { Fragment, Inverse } from "../lib/solver";
import { indexing } from "../lib/navigation";
import { useBinary } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { FormatInput } from "./FormatInput";
import { KeyField } from "./KeyField";
import { emptied } from "./fragment";

/** Opens the listing at the lines the fragment came from. */
function showListing(listing: NonNullable<Fragment["listing"]>, line: number) {
  const state = useWorkspace.getState();
  if (listing.pane === "assembly") {
    state.set({ address: listing.range.cursor });
    state.showPane("assembly", { assemblySelection: listing.range });
  } else if (listing.fromRead) {
    state.set({ mode: "READ" });
    state.showPane("decompiler");
  } else {
    state.set({ mode: "RAW" });
    state.showPane("decompiler", { line, rawSelection: listing.range });
  }
}

/** Where the fragment comes from, and the way back there. */
export function FragmentBar({
  fragment,
  canReturn,
  previous,
  replace,
}: {
  fragment: Fragment;
  canReturn: boolean;
  previous: Fragment | null;
  replace: (fragment: Fragment) => void;
}) {
  const { listing, startLine: line } = fragment;
  return (
    <div className="reit-file">
      {listing && canReturn ? (
        <button
          className="icon-button"
          title="Back to the original listing"
          aria-label="Back to the original listing"
          onClick={() => showListing(listing, line)}
        >
          <ArrowLeft size={15} />
        </button>
      ) : (
        <FileCode2 size={14} />
      )}
      <span title={fragment.origin}>{fragment.origin}</span>
      <code>
        L{line}
        {fragment.source.includes("\n") &&
          "–" + (line + fragment.source.split("\n").length - 1)}
      </code>
      <span className="spacer" />
      {previous && (
        <button
          className="icon-button"
          title="Restore previous fragment"
          aria-label="Restore previous fragment"
          onClick={() => replace(previous)}
        >
          <RotateCcw size={13} />
        </button>
      )}
      <button
        className="icon-button"
        title="Clear fragment"
        aria-label="Clear fragment"
        disabled={!fragment.source && !fragment.key && !fragment.target}
        onClick={() => replace(emptied(fragment))}
      >
        <X size={14} />
      </button>
    </div>
  );
}

/** The known output, and the key when the fragment uses one. */
export function KnownOutput({
  fragment,
  result,
  indexed,
  keyed,
  busy,
  edit,
}: {
  fragment: Fragment;
  result: Inverse | null;
  indexed: boolean;
  keyed: boolean;
  busy: boolean;
  edit: (fields: Partial<Fragment>) => void;
}) {
  const binary = useBinary().data;
  const array = result?.permutation;
  const bytes = indexed || fragment.mode === "bytes";
  const known = array?.origin ? (result?.target ?? "") : fragment.target;
  const editKnown = (target: string) =>
    edit(indexed ? { target, reference: "manual" } : { target });
  const hint = () => {
    if (indexed)
      return result?.output_name ? `${result.output_name} · hex` : "Hex";
    if (fragment.fromStdout) return "From stdout · check";
    // The width of a decompiled variable is a guess of the decompiler.
    if (fragment.listing?.pane === "decompiler" && fragment.mode === "integer")
      return "Check word width";
    return "Optional";
  };
  const note = () => {
    if (keyed) return "The key stays out of the generated file.";
    if (!indexed) return "Leave output empty to generate the inverse only.";
    return array?.origin
      ? "Initial bytes from the file. Edit to supply your own."
      : "Use the converter to enter text or a byte array.";
  };
  return (
    <div className="reit-parameters">
      {bytes && <FormatInput input={known} apply={editKnown} knownOutput />}
      <label>
        <span>
          {indexed ? "Reference bytes" : "Known output"}{" "}
          <small
            title={
              fragment.fromStdout
                ? "Check that the program printed the result of this selection."
                : undefined
            }
          >
            {hint()}
          </small>
        </span>
        <textarea
          rows={bytes ? 2 : 1}
          aria-label="Known output"
          placeholder={bytes ? "Hex bytes" : "Decimal, 0x hex or 0b binary"}
          value={known}
          spellCheck={false}
          onChange={(e) => editKnown(e.target.value)}
        />
      </label>
      {keyed && (
        <KeyField
          value={fragment.key}
          placeholder="Enter a known hex key"
          onChange={(key) => edit({ key })}
        />
      )}
      {indexed && binary && !indexing(binary) && !array?.origin && (
        <button
          className="index-load"
          title={"Read the exact named object from " + binary.name}
          disabled={(!array && !fragment.target.trim()) || busy}
          onClick={() =>
            edit({ target: "", reference: { binaryId: binary.id } })
          }
        >
          <FileBox size={14} />
          <span>
            Read {result?.output_name ?? "symbol"} from {binary.name}
          </span>
        </button>
      )}
      <p>{note()}</p>
    </div>
  );
}
