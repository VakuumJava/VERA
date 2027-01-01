import {
  ArrowUpRight,
  Braces,
  Copy,
  FileCode2,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useBinary, useFunctions, usePrepareBinary } from "../lib/queries";
import { indexing, openFunction } from "../lib/navigation";
import { useWorkspace } from "../lib/store";
import { bytes } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { Empty, ErrorState, Loading, Status } from "../ui/Common";
import { FileReview } from "../assistant/FileReview";
import { Triage } from "./Triage";
import { Work } from "./Work";

export function Overview() {
  const query = useBinary(),
    functions = useFunctions();
  const prepare = usePrepareBinary();
  const set = useWorkspace((s) => s.set);
  const showPane = useWorkspace((s) => s.showPane);
  if (query.isLoading) return <Loading>Identifying binary…</Loading>;
  if (query.isError)
    return <ErrorState error={query.error} retry={() => query.refetch()} />;
  if (!query.data)
    return (
      <Empty title="Open a binary to begin">
        Import an ELF, PE or Mach-O file from the toolbar.
      </Empty>
    );
  const binary = query.data,
    meta = binary.metadata;
  const report = binary.preparation;
  const mains = report
    ? functions.data?.filter(
        (f) =>
          !f.external &&
          !f.decompile_error &&
          ["main", "_main", "wmain", "WinMain", "wWinMain"].includes(
            f.original_name ?? f.name,
          ),
      )
    : undefined;
  const main = mains?.length === 1 ? mains[0] : undefined;
  const problem =
    binary.error ||
    (binary.status === "interrupted"
      ? "Indexing stopped when the service closed."
      : binary.status === "cancelled"
        ? "Indexing was cancelled."
        : null);
  return (
    <div className="overview scroll-pane">
      <div className="overview-title">
        <div className="file-mark">
          <FileCode2 size={26} />
        </div>
        <div>
          <div className="eyebrow">BINARY OVERVIEW</div>
          <h1>{binary.name}</h1>
          <p>
            {meta
              ? `${meta.format} / ${meta.architecture} / ${meta.bits}-bit / ${meta.endianness}`
              : problem
                ? "File retained for retry"
                : "Reading binary structure…"}
          </p>
        </div>
        <Status value={binary.status} />
      </div>
      {problem && (
        <ErrorState
          error={problem}
          retry={
            prepare.isPending
              ? undefined
              : () =>
                  prepare.mutate(binary.id, {
                    onError: (e) => set({ notice: e.message }),
                  })
          }
        />
      )}
      {!!report?.failed && (
        <details className="listing-errors">
          <summary>{report.failed} failed to decompile</summary>
          <ul>
            {functions.data
              ?.filter((f) => f.decompile_error)
              .map((f) => (
                <li key={f.address}>
                  <code>
                    {f.name} · {f.address}
                  </code>{" "}
                  {f.decompile_error}
                </li>
              ))}
          </ul>
        </details>
      )}
      {!meta ? (
        indexing(binary) ? (
          <Loading>Inspecting headers and sections…</Loading>
        ) : null
      ) : (
        <>
          <div className="binary-stats">
            <div>
              <span>FILE SIZE</span>
              <strong>{bytes(binary.size)}</strong>
            </div>
            <div>
              <span>FUNCTIONS</span>
              <strong>{functions.data?.length ?? "—"}</strong>
            </div>
            <div>
              <span>ENTRY POINT</span>
              <button
                className="text-link mono"
                onClick={() =>
                  openFunction(
                    binary,
                    meta.entrypoint,
                    "entry point",
                    meta.imagebase,
                  )
                }
              >
                {meta.entrypoint}
                <ArrowUpRight size={13} />
              </button>
            </div>
            <div>
              <span>ENTROPY</span>
              <strong>
                {meta.entropy.toFixed(2)}
                <small> / 8</small>
              </strong>
            </div>
          </div>
          {report && (
            <div className="prepared-actions">
              <span
                title={`${report.lines.toLocaleString()} non-empty C lines · ${report.external} external functions excluded`}
              >
                <Braces size={16} /> {report.prepared.toLocaleString()} /{" "}
                {report.total.toLocaleString()} decompiled
              </span>
              {main && (
                <button
                  className="primary"
                  onClick={() => openFunction(binary, main.address, main.name)}
                  title={`${main.name} · ${main.address}`}
                >
                  Open {main.original_name ?? main.name}{" "}
                  <ArrowUpRight size={14} />
                </button>
              )}
              <button
                disabled={!report.lines}
                onClick={() =>
                  set({
                    palette: true,
                    searchPreset: { scope: "pseudocode", text: "" },
                  })
                }
                title="Search all RAW pseudocode · Ctrl Alt F"
              >
                <Search size={14} /> Search pseudocode
              </button>
            </div>
          )}
          <Work binary={binary} />
          <Triage binary={binary} />
          <FileReview binary={binary} />
          <div className="hash-line">
            <span>SHA-256</span>
            <code>{binary.sha256}</code>
            <button
              className="icon-button"
              aria-label="Copy SHA-256"
              onClick={() => void copyText(binary.sha256, "SHA-256")}
            >
              <Copy size={13} />
            </button>
          </div>
          <section className="overview-section">
            <div className="section-heading">
              <h2>Entropy map</h2>
              <span>{meta.entropy_map.length} blocks · Select to open HEX</span>
            </div>
            <div
              className="entropy-chart"
              role="group"
              aria-label="Entropy by file offset, zero to eight bits per byte"
            >
              <span className="entropy-axis">
                8<br />4<br />0
              </span>
              <div className="entropy-bars">
                {meta.entropy_map.map((b, i) => (
                  <button
                    key={i}
                    aria-label={`Offset ${b.offset}, entropy ${b.entropy}`}
                    title={`Open HEX at ${b.offset} · ${b.entropy.toFixed(2)} bits/byte`}
                    style={{
                      height: `${Math.max(3, (b.entropy / 8) * 100)}%`,
                      animationDelay: `${(i * 180) / meta.entropy_map.length}ms`,
                    }}
                    onClick={() => {
                      set({
                        address: null,
                        selectedOp: null,
                        inspection: null,
                      });
                      showPane("hex", { offset: b.offset });
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="chart-labels mono">
              <span>0x0</span>
              <span>0x{binary.size.toString(16)}</span>
            </div>
          </section>
          <section className="overview-section">
            <div className="section-heading">
              <h2>Sections</h2>
              <span>{meta.sections.length} sections</span>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Virtual address</th>
                    <th>Offset</th>
                    <th className="numeric">Size</th>
                    <th>Entropy</th>
                  </tr>
                </thead>
                <tbody>
                  {meta.sections.map((s, i) => (
                    <tr key={i}>
                      <td>
                        <button
                          className="text-link mono"
                          disabled={!s.file_size}
                          title={
                            s.file_size
                              ? `Open HEX at ${s.offset}`
                              : "Section has no file bytes"
                          }
                          onClick={() => {
                            set({
                              address: s.mapped ? s.address : null,
                              selectedOp: null,
                              inspection: null,
                            });
                            showPane("hex", { offset: s.offset });
                          }}
                        >
                          {s.name || "(unnamed)"}
                        </button>
                      </td>
                      <td className="mono">{s.address}</td>
                      <td className="mono muted">{s.offset}</td>
                      <td className="numeric mono">{bytes(s.size)}</td>
                      <td>
                        <span
                          className={`entropy-number ${s.unusual ? "warning" : ""}`}
                        >
                          {s.file_size ? s.entropy.toFixed(2) : "—"}
                        </span>
                        <span className="mini-meter">
                          <span
                            style={{ width: `${(s.entropy / 8) * 100}%` }}
                          />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="overview-section">
            <div className="section-heading">
              <h2>
                <ShieldCheck size={15} /> Binary properties
              </h2>
              <span>Header and import evidence</span>
            </div>
            <div className="properties">
              {Object.entries({
                ...meta.protections,
                "Debug symbols": meta.debug_symbols,
              }).map(([k, v]) => (
                <div key={k}>
                  <span>{k}</span>
                  <span className={v === true ? "success" : "muted"}>
                    {typeof v === "boolean"
                      ? v
                        ? "Present"
                        : "Not detected"
                      : v}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <section className="overview-section">
            <div className="section-heading">
              <h2>Compiler & packer detection</h2>
              <Status value={meta.detection?.status || "unavailable"} />
            </div>
            <p className="muted">{meta.detection?.message}</p>
            {meta.detection?.result !== undefined && (
              <pre className="detection-result">
                {JSON.stringify(meta.detection.result, null, 2)}
              </pre>
            )}
          </section>
        </>
      )}
    </div>
  );
}
