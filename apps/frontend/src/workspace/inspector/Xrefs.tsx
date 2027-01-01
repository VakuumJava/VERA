import { useMemo } from "react";
import { ArrowDownLeft, ArrowUpRight, Binary } from "lucide-react";
import { isReference } from "../../lib/calls";
import { offsetOf } from "../../hex/hexdata";
import { useBinary, useFunctions } from "../../lib/queries";
import { useWorkspace } from "../../lib/store";
import type { FunctionDetail, Xref } from "../../lib/types";

const words = (type: string) => type.replaceAll("_", " ").toLowerCase();

export function Xrefs({ fn }: { fn: FunctionDetail }) {
  const functions = useFunctions().data;
  const sections = useBinary().data?.metadata?.sections;
  const known = useMemo(
    () => new Map((functions ?? []).map((f) => [f.address, f])),
    [functions],
  );
  const groups = useMemo(() => {
    const refs = fn.xrefs.filter(isReference);
    const incoming = refs.filter((x) => x.direction === "incoming");
    const out = refs.filter((x) => x.direction !== "incoming");
    const calls = out.filter((x) => /CALL/.test(x.type) || known.has(x.to));
    const jumps = out.filter((x) => /JUMP/.test(x.type) && !known.has(x.to));
    const data = out.filter((x) => !calls.includes(x) && !jumps.includes(x));
    return [
      { title: "Used by", rows: incoming, empty: "No direct reference found." },
      { title: "Calls", rows: calls },
      { title: "Uses data", rows: data },
      { title: "Jumps inside", rows: jumps, folded: true },
    ];
  }, [fn, known]);
  const open = (ref: Xref) => {
    const state = useWorkspace.getState();
    if (ref.direction === "incoming") {
      if (ref.function_address)
        state.navigate(ref.function_address, { address: ref.from });
      else state.navigate(ref.from);
      return;
    }
    if (known.has(ref.to) || /CALL/.test(ref.type)) {
      state.navigate(ref.to, { callSite: ref.from });
      return;
    }
    if (/JUMP/.test(ref.type)) {
      state.set({ address: ref.to, selectedOp: null, inspection: null });
      return;
    }
    state.set({ address: ref.to, selectedOp: null, inspection: null });
    state.showPane("hex");
  };
  const row = (ref: Xref, i: number) => {
    const incoming = ref.direction === "incoming";
    const target = incoming ? ref.function_address : ref.to;
    const info = target ? known.get(target) : undefined;
    const stored =
      incoming || info || !sections || offsetOf(sections, ref.to) !== null;
    return (
      <button
        className="xref-row"
        key={i}
        data-peek={info && !info.external ? info.address : undefined}
        onClick={() => open(ref)}
      >
        <span>
          {incoming ? (
            <ArrowDownLeft size={14} />
          ) : info ? (
            <ArrowUpRight size={14} />
          ) : (
            <Binary size={14} />
          )}
          <strong>
            {info?.name || ref.name || (incoming ? ref.from : ref.to)}
          </strong>
          <small>{words(ref.type)}</small>
        </span>
        <code>
          {ref.from} → {ref.to}
          {!stored && " · memory only"}
        </code>
      </button>
    );
  };
  return (
    <div className="xref-groups">
      {groups.map(
        (group) =>
          (group.rows.length > 0 || group.empty) && (
            <details key={group.title} open={!group.folded}>
              <summary>
                {group.title} <span>{group.rows.length}</span>
              </summary>
              {group.rows.length ? (
                group.rows.map(row)
              ) : (
                <p className="muted">{group.empty}</p>
              )}
            </details>
          ),
      )}
    </div>
  );
}
