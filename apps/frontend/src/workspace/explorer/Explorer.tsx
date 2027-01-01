import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDownWideNarrow, FileCode2, Search } from "lucide-react";
import { colors, useAnnotations, useNotes } from "../../edits/annotations";
import { usePatches } from "../../edits/patches";
import { actionOf, useKeyLabel, useKeymap } from "../../lib/keymap";
import { indexing, openFunction } from "../../lib/navigation";
import { useBinary, useFunctions } from "../../lib/queries";
import { dialogOpen, keyOf } from "../../lib/shortcuts";
import { useWorkspace } from "../../lib/store";
import type { MarkColor } from "../../lib/types";
import { ErrorState, Loading, Status } from "../../ui/Common";
import {
  categories,
  entriesOf,
  sortFunctions,
  type Category,
  type Order,
} from "./entries";
import { EntryRow } from "./EntryRow";
import { NoteActions, PatchActions } from "./ExplorerActions";

// The same empty list every time, so nothing is computed again.
const none: never[] = [];
const fields = "input,textarea,select,[contenteditable=true],.monaco-editor";

/** Puts the cursor into the filter field from anywhere in the workspace. */
function useFilterKey() {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.shiftKey || e.ctrlKey) return;
      if (e.altKey || e.metaKey || dialogOpen()) return;
      if (e.target instanceof HTMLElement && e.target.closest(fields)) return;
      if (actionOf(useKeymap.getState().custom, keyOf(e)) !== "filter") return;
      if (!field.current?.getClientRects().length) return;
      e.preventDefault();
      field.current.focus();
      field.current.select();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  return field;
}

/** Everything found in the file: functions, strings, symbols and your notes. */
export function Explorer() {
  const binary = useBinary().data;
  const functions = useFunctions();
  const annotations = useAnnotations().data ?? none;
  const notes = useNotes();
  const patches = usePatches().data ?? none;
  const open = useWorkspace((s) => s.functionAddress);
  const pending = useWorkspace((s) => s.pendingFunction?.address);
  const filterKey = useKeyLabel("filter");
  const meta = binary?.metadata;

  const [category, setCategory] = useState<Category>("functions");
  const [filter, setFilter] = useState("");
  const [order, setOrder] = useState<Order>("address");
  const [chosenColor, setColor] = useState<MarkColor | null>(null);
  const coloured = category === "functions" || category === "notes";
  const used = colors.filter((c) => annotations.some((n) => n.color === c.id));
  // The last function of a colour may lose it while the filter is on.
  const color =
    coloured && used.some((c) => c.id === chosenColor) ? chosenColor : null;

  const ordered = useMemo(
    () => sortFunctions(functions.data ?? none, order),
    [functions.data, order],
  );
  const entries = useMemo(
    () =>
      entriesOf(category, { functions: ordered, meta, annotations, patches }),
    [category, ordered, meta, annotations, patches],
  );
  const shown = useMemo(() => {
    const text = filter.toLowerCase();
    if (!text && !color) return entries;
    return entries.filter(({ label, detail, address }) => {
      const words = `${label} ${detail} ${address}`.toLowerCase();
      const marked =
        !color || (!!address && notes.get(address)?.color === color);
      return marked && words.includes(text);
    });
  }, [entries, filter, color, notes]);

  const scroll = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 46,
    overscan: 8,
  });
  // A new order starts from its first row. Otherwise the open function stays
  // in sight.
  const lastOrder = useRef(order);
  useEffect(() => {
    if (lastOrder.current !== order) {
      lastOrder.current = order;
      scroll.current?.scrollTo({ top: 0 });
      return;
    }
    if (category !== "functions" || !open || filter) return;
    const index = shown.findIndex((row) => row.address === open);
    if (index >= 0) list.scrollToIndex(index, { align: "auto" });
  }, [category, open, shown, filter, list, order]);

  const field = useFilterKey();
  /** Enter opens the function when the filter leaves no doubt which one. */
  const openMatch = () => {
    const matches =
      shown.length === 1
        ? shown
        : shown.filter((row) => row.label === filter || row.address === filter);
    const [match] = matches;
    if (matches.length !== 1 || match.kind !== "function" || !match.address)
      return false;
    openFunction(binary, match.address, match.label, match.base);
    field.current?.blur();
    return true;
  };

  const emptyText = () => {
    if (filter || color) return "No matching entries.";
    if (binary?.status === "analyzing") return "Analysis is still running.";
    if (category === "notes")
      return "No notes yet. Right-click code or a function to add one.";
    if (category === "patches")
      return "No changed bytes. Use Edit in HEX, or change an instruction in Assembly.";
    return "No entries in this binary.";
  };
  const format = () => {
    if (meta) return `${meta.format} · ${meta.architecture}`;
    return indexing(binary) ? "Identifying binary" : "No metadata";
  };
  const has = { notes: annotations.length > 0, patches: patches.length > 0 };

  return (
    <div className="explorer panel-fill">
      <div className="explorer-file">
        <FileCode2 size={17} />
        <strong title={binary?.name}>{binary?.name || "No binary open"}</strong>
      </div>
      {binary && (
        <div className="explorer-meta">
          <span>{format()}</span>
          <Status value={binary.status} />
        </div>
      )}
      <div
        className="explorer-categories"
        role="tablist"
        aria-label="Binary entities"
      >
        {categories.map((c) => (
          <button
            key={c.key}
            role="tab"
            aria-selected={category === c.key}
            title={c.label}
            aria-label={c.label}
            onClick={() => {
              setCategory(c.key);
              setFilter("");
            }}
          >
            <c.icon size={15} />
            {c.key in has && has[c.key as keyof typeof has] && (
              <i aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
      <div className="pane-heading">
        <span>{categories.find((c) => c.key === category)?.label}</span>
        <span className="count">
          {shown.length !== entries.length && `${shown.length} / `}
          {entries.length}
        </span>
        {category === "functions" && (
          <label className="function-order" title="Sort functions">
            <ArrowDownWideNarrow size={14} />
            <select
              aria-label="Sort functions"
              value={order}
              onChange={(e) => setOrder(e.target.value as Order)}
            >
              <option value="address">Address</option>
              <option value="size">Largest</option>
              <option value="name">Name</option>
              {!!binary?.preparation?.failed && (
                <option value="failed">Failed first</option>
              )}
            </select>
          </label>
        )}
      </div>
      <label className="search-field">
        <Search size={13} />
        <input
          ref={field}
          aria-label={`Search ${category}`}
          value={filter}
          placeholder={`Filter ${category}…`}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setFilter("");
            const ready = !e.nativeEvent.isComposing && !!filter.trim();
            if (e.key === "Enter" && ready && openMatch()) e.preventDefault();
          }}
        />
        <kbd>{filterKey}</kbd>
      </label>
      {coloured && used.length > 0 && (
        <div className="mark-filter" role="group" aria-label="Filter by colour">
          {used.map((c) => (
            <button
              key={c.id}
              data-mark={c.id}
              aria-pressed={color === c.id}
              aria-label={c.label}
              title={`Only ${c.label.toLowerCase()}`}
              onClick={() => setColor(color === c.id ? null : c.id)}
            />
          ))}
          {color && (
            <button className="text-link" onClick={() => setColor(null)}>
              Show all
            </button>
          )}
        </div>
      )}
      {binary && category === "notes" && has.notes && (
        <NoteActions binary={binary} />
      )}
      {binary && category === "patches" && has.patches && (
        <PatchActions binary={binary} patches={patches} />
      )}
      {functions.isError && (
        <ErrorState error={functions.error} retry={() => functions.refetch()} />
      )}
      {functions.isLoading ? (
        <Loading>Indexing functions…</Loading>
      ) : (
        <div
          ref={scroll}
          className="virtual-list"
          role="list"
          aria-label={category}
        >
          <div style={{ height: list.getTotalSize(), position: "relative" }}>
            {list.getVirtualItems().map((item) => {
              const entry = shown[item.index];
              const { address } = entry;
              return (
                <EntryRow
                  key={item.key}
                  entry={entry}
                  note={address ? notes.get(address) : undefined}
                  binary={binary}
                  selected={!!address && address === (pending ?? open)}
                  style={{
                    position: "absolute",
                    width: "100%",
                    height: item.size,
                    transform: `translateY(${item.start}px)`,
                  }}
                />
              );
            })}
          </div>
          {!shown.length && <p className="list-empty">{emptyText()}</p>}
        </div>
      )}
      <div className="panel-foot">
        <span>
          {category === "functions" && functions.data?.[0]?.source === "IDA Pro"
            ? "IDA Pro"
            : meta?.source || "Static analysis"}
        </span>
        <span>{meta?.bits ? `${meta.bits}-bit` : ""}</span>
      </div>
    </div>
  );
}
