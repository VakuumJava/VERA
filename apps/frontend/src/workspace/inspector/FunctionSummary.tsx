import { useMemo, useState } from "react";
import { Bookmark, PencilLine, Shapes } from "lucide-react";
import { annotate, colors, useNotes } from "../../edits/annotations";
import { isReference } from "../../lib/calls";
import { useKeyLabel } from "../../lib/keymap";
import { openFunction } from "../../lib/navigation";
import { useBinary, useFunctions } from "../../lib/queries";
import { useWorkspace } from "../../lib/store";
import type { Address, FunctionDetail } from "../../lib/types";
import { useTypes } from "../../edits/userTypes";
import { setColor } from "../menuEntries";

const FEW = 6;

interface Place {
  address: Address;
  name: string;
  external: boolean;
}

// What a function is and what surrounds it, before any deeper analysis.
export function FunctionSummary({
  fn,
  children,
}: {
  fn: FunctionDetail;
  children?: React.ReactNode;
}) {
  const binary = useBinary().data;
  const functions = useFunctions().data;
  const note = useNotes().get(fn.address);
  const own = useTypes().data?.functions[fn.address];
  const typeKey = useKeyLabel("type"),
    nameKey = useKeyLabel("rename"),
    bookmarkKey = useKeyLabel("bookmark");
  const set = useWorkspace((s) => s.set);
  const listed = functions?.find((f) => f.address === fn.address);
  const name = listed?.name ?? fn.name;
  const { callers, callees, strings } = useMemo(() => {
    const known = new Map((functions ?? []).map((f) => [f.address, f]));
    const text = new Map(
      (binary?.metadata?.strings ?? []).map((s) => [s.address, s.value]),
    );
    const callers = new Map<Address, Place>(),
      callees = new Map<Address, Place>(),
      strings = new Map<Address, string>();
    for (const ref of fn.xrefs) {
      if (!isReference(ref)) continue;
      const incoming = ref.direction === "incoming";
      const other = incoming ? ref.function_address : ref.to;
      const info = other ? known.get(other) : undefined;
      if (info && info.address !== fn.address)
        (incoming ? callers : callees).set(info.address, info);
      if (!incoming && text.has(ref.to)) strings.set(ref.to, text.get(ref.to)!);
    }
    return {
      callers: [...callers.values()],
      callees: [...callees.values()],
      strings: [...strings].map(([address, value]) => ({ address, value })),
    };
  }, [fn, functions, binary]);
  const fail = (error: Error) => set({ notice: error.message });
  return (
    <>
      <div className="summary-head">
        <h3 className="mono" title={name}>
          {name}
        </h3>
        <button
          className="icon-button"
          aria-label="Rename function"
          title={`Rename function · ${nameKey}`}
          onClick={() =>
            set({ prompt: { kind: "rename", address: fn.address, name } })
          }
        >
          <PencilLine size={14} />
        </button>
        <button
          className="icon-button"
          aria-pressed={!!note?.bookmark}
          aria-label="Bookmark function"
          title={`Bookmark function · ${bookmarkKey}`}
          onClick={() =>
            void annotate(fn.address, { bookmark: !note?.bookmark }).catch(fail)
          }
        >
          <Bookmark size={14} fill={note?.bookmark ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="function-facts">
        <span className="mono">{fn.address}</span>
        <span>{fn.instructions.length} instructions</span>
        <span className="mark-picker" role="group" aria-label="Function colour">
          {colors.map((color) => (
            <button
              key={color.id}
              data-mark={color.id}
              aria-pressed={note?.color === color.id}
              aria-label={color.label}
              title={color.label}
              onClick={() =>
                setColor(fn.address, note?.color === color.id ? null : color.id)
              }
            />
          ))}
        </span>
      </div>
      <button
        className="function-type"
        title={`Change the function type · ${typeKey}`}
        onClick={() =>
          set({ prompt: { kind: "type", address: fn.address, name } })
        }
      >
        <code>{own ?? listed?.signature ?? fn.signature}</code>
        <span>
          <Shapes size={13} /> {own ? "Your type" : "Type"}
        </span>
      </button>
      {children}
      <Links title="Called by" items={callers} empty="No direct caller found" />
      <Links title="Calls" items={callees} />
      {strings.length > 0 && <Strings items={strings} />}
    </>
  );
}

function Links({
  title,
  items,
  empty,
}: {
  title: string;
  items: Place[];
  empty?: string;
}) {
  const [all, showAll] = useState(false);
  const binary = useBinary().data;
  const set = useWorkspace((s) => s.set);
  if (!items.length && !empty) return null;
  return (
    <div className="summary-links">
      <h4>
        {title}
        {items.length > 0 && <span>{items.length}</span>}
      </h4>
      {items.length ? (
        <div>
          {items.slice(0, all ? undefined : FEW).map((item) => (
            <button
              key={item.address}
              className="chip"
              data-external={item.external || undefined}
              data-peek={item.external ? undefined : item.address}
              data-function={item.address}
              title={
                item.external ? `Imported · find references` : item.address
              }
              onClick={() =>
                item.external
                  ? set({
                      palette: true,
                      searchPreset: { scope: "references", text: item.address },
                    })
                  : openFunction(binary, item.address, item.name)
              }
            >
              {item.name}
            </button>
          ))}
          {items.length > FEW && (
            <button className="text-link" onClick={() => showAll(!all)}>
              {all ? "Show fewer" : `${items.length - FEW} more`}
            </button>
          )}
        </div>
      ) : (
        <p className="muted">{empty}</p>
      )}
    </div>
  );
}

function Strings({ items }: { items: { address: Address; value: string }[] }) {
  const [all, showAll] = useState(false);
  const set = useWorkspace((s) => s.set);
  return (
    <div className="summary-links">
      <h4>
        Strings<span>{items.length}</span>
      </h4>
      <div className="summary-strings">
        {items.slice(0, all ? undefined : FEW).map((item) => (
          <button
            key={item.address}
            title={`${item.address} · find references`}
            onClick={() =>
              set({
                palette: true,
                searchPreset: { scope: "references", text: item.address },
              })
            }
          >
            <code>{item.value}</code>
          </button>
        ))}
        {items.length > FEW && (
          <button className="text-link" onClick={() => showAll(!all)}>
            {all ? "Show fewer" : `${items.length - FEW} more`}
          </button>
        )}
      </div>
    </div>
  );
}
