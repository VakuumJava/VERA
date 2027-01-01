import { useState, useEffect, useMemo, useRef } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  Link2,
  LoaderCircle,
  Search,
} from "lucide-react";
import { useWorkspace, type SearchScope } from "../../lib/store";
import { useBinary, useFunction, useFunctions } from "../../lib/queries";
import { hasListings, indexing } from "../../lib/navigation";
import { api, canonicalAddress } from "../../lib/api";
import { readerLines, useNames, variableRows } from "../../code/reader";
import { localSearch } from "../../lib/search";
import type { ListingResults } from "../../lib/types";
import { useRecent } from "../../workspace/recent";
import { useLocalJob } from "../../lib/useLocalJob";
import { Modal } from "../../ui/Common";
import { type Action, type FileActions, commands } from "./commands";
import {
  codeResults,
  listingRow,
  openHex,
  stringResults,
  symbolResults,
  variableResults,
  widerSearches,
} from "./results";
import { hintOf, isRemote, queryProblem, scopes, unitOf } from "./scopes";

// Local results shown at first, and added by Show more.
const PAGE = 60;

/** The matched text, with only a little of what comes before it. */
function Mark({ label, query }: { label: string; query: string }) {
  const i = label.toLowerCase().indexOf(query.toLowerCase());
  if (i === -1 || !query) return label;
  const start = Math.max(0, i - 25);
  return (
    <>
      {start > 0 ? "…" : ""}
      {label.slice(start, i)}
      <mark>{label.slice(i, i + query.length)}</mark>
      {label.slice(i + query.length)}
    </>
  );
}

export function CommandPalette(props: FileActions) {
  const state = useWorkspace();
  if (!state.palette) return null;
  return (
    <Modal
      open
      onOpenChange={(palette) => state.set({ palette })}
      title="Go to anything"
      description="Search local code and data or run a command."
    >
      <SearchPanel {...props} key={state.binaryId} />
    </Modal>
  );
}

function SearchPanel(files: FileActions) {
  const state = useWorkspace();
  const binary = useBinary().data,
    fn = useFunction().data,
    functions = useFunctions().data;
  const preset = state.searchPreset;
  const [scope, setScope] = useState<SearchScope>(preset?.scope ?? "all");
  const [search, setSearch] = useState(preset?.text ?? "");
  const [cursor, setCursor] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const input = useRef<HTMLInputElement>(null);
  const { run, reset, result, busy, error } = useLocalJob<ListingResults>();
  const names = useNames((s) => s.names);
  const visited = useRecent((s) => s.files[state.binaryId ?? ""]);

  const query = search.trim();
  const remote = isRemote(scope);
  const problem = queryProblem(scope, query);
  const waiting =
    remote &&
    (indexing(binary) ||
      (scope !== "bytes" && !hasListings(binary)) ||
      (scope === "pseudocode" && !binary?.preparation));
  const canSearch = !waiting && !!binary && !!query && !problem;

  const find = (kind: SearchScope, text: string, start?: string) => {
    const query = kind === "references" ? canonicalAddress(text) : text.trim();
    const listed = kind === "bytes" || hasListings(binary);
    if (!query || !binary || indexing(binary) || !listed) return;
    setCursor(0);
    void run((signal) =>
      api<ListingResults>(`/binaries/${binary.id}/search`, {
        method: "POST",
        signal,
        body: JSON.stringify({ kind, query, start }),
      }),
    );
  };
  // Another pane may open the palette with a search already filled in.
  useEffect(() => {
    if (!preset || !remote || !canSearch) return;
    const initial = setTimeout(() => find(preset.scope, preset.text), 0);
    return () => clearTimeout(initial);
  }, []);
  const change = (text: string) => {
    setSearch(text);
    setCursor(0);
    setLimit(PAGE);
    reset();
  };
  const choose = (scope: SearchScope, text = search) => {
    setScope(scope);
    change(text);
    input.current?.focus();
  };
  const ask = (scope: SearchScope, text: string) => {
    choose(scope, text);
    find(scope, text);
  };

  const inCode = scope === "code" || scope === "all";
  const lines = useMemo(
    () => (fn ? readerLines(fn, state.binaryId!, names) : []),
    [fn, names, state.binaryId],
  );
  const variables = useMemo(
    () => (fn ? variableRows(fn, state.binaryId!, names) : []),
    [fn, names, state.binaryId],
  );
  const hits = useMemo(
    () => (fn && inCode ? localSearch(fn, lines, query, limit + 1) : []),
    [fn, lines, query, inCode, limit],
  );

  const remoteResults = (): Action[] => {
    const rows = (result?.items ?? []).map(listingRow);
    if (result?.next)
      rows.push({
        label: "Continue search",
        kind: "Next page",
        icon: ChevronRight,
        run: () => find(scope, query, result.next!),
        keepOpen: true,
      });
    return rows;
  };
  const localResults = (): Action[] => {
    const all = scope === "all";
    const rows: Action[] = [];
    if (all) {
      const symbols = symbolResults({
        query,
        binary,
        functions,
        recent: (visited ?? []).filter((a) => a !== state.functionAddress),
        limit,
        ask,
      });
      rows.push(...symbols.first);
      if (!query) rows.push(...commands(files, binary));
      rows.push(...symbols.functions);
    }
    if (inCode && fn) {
      if (query) rows.push(...variableResults(fn, variables, query));
      rows.push(...codeResults(fn, hits));
    }
    if (scope === "strings" || (all && query))
      rows.push(...stringResults(binary, query, limit, ask));
    if (all && query) {
      const named = (a: Action) =>
        a.label.toLowerCase().includes(query.toLowerCase());
      rows.push(...commands(files, binary).filter(named));
      rows.push(...widerSearches(binary, query, ask));
    }
    if (rows.length <= limit) return rows;
    return [
      ...rows.slice(0, limit),
      {
        label: "Show more",
        kind: "Local",
        icon: ChevronRight,
        keepOpen: true,
        run: () => setLimit(limit + PAGE),
      },
    ];
  };
  const actions = remote ? remoteResults() : localResults();

  const reference = scope === "references" ? canonicalAddress(query) : null;
  const referenced = reference
    ? binary?.metadata?.strings.find((s) => s.address === reference)
    : undefined;
  const emptyText = () => {
    if (waiting)
      return indexing(binary)
        ? "Preparing functions… Search will be available after analysis."
        : "This search needs an IDA index. File byte search is available.";
    if (remote && !result) {
      if (!query) return hintOf(scope);
      return problem ?? "Press Enter to search the binary.";
    }
    if (!query) return "Type to search this function.";
    if (scope === "references") return "IDA found no direct memory references.";
    return `No results for “${query}”.`;
  };
  const available = (key: SearchScope) => {
    if (key === "all") return true;
    if (key === "code") return !!fn;
    if (key === "pseudocode") return !!binary?.preparation;
    return !!state.binaryId && !indexing(binary);
  };

  const active = Math.min(cursor, actions.length - 1);
  const activate = (action: Action) => {
    if (!action.keepOpen) state.set({ palette: false });
    action.run();
  };
  useEffect(() => {
    document
      .getElementById("command-" + active)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div className="search-panel">
      <form
        className="palette-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (remote && !result && canSearch && !busy) find(scope, query);
          else if (actions[active]) activate(actions[active]);
        }}
      >
        <Search size={17} />
        <input
          ref={input}
          autoFocus
          maxLength={256}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={actions.length > 0}
          aria-controls="command-options"
          aria-activedescendant={active >= 0 ? "command-" + active : undefined}
          aria-label="Search commands, functions or addresses"
          placeholder={hintOf(scope)}
          value={search}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (!move || !actions.length) return;
            e.preventDefault();
            setCursor((active + move + actions.length) % actions.length);
          }}
        />
        {busy ? (
          <button type="button" onClick={reset}>
            <LoaderCircle size={13} className="spin" />
            Cancel
          </button>
        ) : remote && !result ? (
          <button type="submit" className="primary" disabled={!canSearch}>
            Find
          </button>
        ) : (
          <kbd>↵</kbd>
        )}
      </form>
      <div className="search-scopes" role="group" aria-label="Search scope">
        {scopes.map((s) => (
          <button
            key={s.key}
            title={
              s.key === "pseudocode"
                ? "Search all RAW pseudocode · Ctrl Alt F"
                : undefined
            }
            aria-pressed={s.key === scope}
            disabled={!available(s.key)}
            onClick={() => choose(s.key)}
          >
            {s.title}
          </button>
        ))}
      </div>
      {reference && (
        <div className="string-reference">
          <Link2 size={14} />
          <code title={referenced?.value}>
            {referenced?.value ?? reference}
          </code>
          <button
            className="text-link"
            onClick={() => {
              state.set({ palette: false });
              openHex(reference, referenced?.offset);
            }}
          >
            HEX <ArrowUpRight size={13} />
          </button>
        </div>
      )}
      {scope === "strings" && binary?.metadata?.strings_truncated && (
        <p className="muted">
          Showing indexed strings only. This binary reached the string limit.
        </p>
      )}
      {error && (
        <p role="alert" className="value-limit">
          {error.message}
        </p>
      )}
      {result && (
        <p className="search-summary" role="status">
          {result.items.length}{" "}
          {result.items.length === 1 ? "result" : "results"} ·{" "}
          {result.scanned.toLocaleString()} {unitOf(scope)} checked on this page
          {result.next ? " · Continue to scan more" : ""}
          {!!result.failed && ` · ${result.failed} failed to decompile`}
        </p>
      )}
      <div
        className="palette-results"
        id="command-options"
        role="listbox"
        aria-label="Search results"
      >
        {actions.map((a, i) => (
          <button
            className={i === active ? "highlighted" : ""}
            key={i}
            id={"command-" + i}
            aria-selected={i === active}
            role="option"
            title={a.label}
            onClick={() => activate(a)}
          >
            <a.icon size={15} />
            <span>
              <Mark label={a.label} query={result?.query ?? query} />
            </span>
            <small>{a.kind}</small>
            {a.address && <code>{a.address}</code>}
          </button>
        ))}
      </div>
      {!actions.length && !busy && !error && (
        <p className="list-empty">{emptyText()}</p>
      )}
      <div className="palette-foot">
        ↑ ↓ Navigate · Enter to open · Esc to close
      </div>
    </div>
  );
}
