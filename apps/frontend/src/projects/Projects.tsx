import { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  Plus,
  ArrowUpRight,
  FileCode2,
  Upload,
  Search,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useProject } from "../lib/queries";
import { OwlScene } from "../ui/OwlScene";
import { about } from "../lib/about";
import { api, bytes } from "../lib/api";
import { useWorkspace } from "../lib/store";
import type { Project } from "../lib/types";
import { Empty, ErrorState, Loading, Status } from "../ui/Common";

export function Projects({
  onCreate,
  onImport,
}: {
  onCreate: () => void;
  onImport: () => void;
}) {
  const state = useWorkspace();
  const input = useRef<HTMLInputElement>(null),
    client = useQueryClient();
  const restore = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append("file", file);
      return api<Project>("/projects/import", { method: "POST", body });
    },
    onSuccess: (p) => {
      state.set({ projectId: p.id });
      void client.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e) => state.set({ notice: e.message }),
  });
  const query = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<Project[]>("/projects"),
  });
  const project = useProject();
  const [filter, setFilter] = useState("");
  const [wanted, setWanted] = useState("");
  const rows = useRef<HTMLDivElement>(null);
  const loaded = !!query.data;
  useEffect(() => {
    if (!state.projectId && query.data?.length)
      state.set({ projectId: query.data[0].id });
  }, [state.projectId, state.set, query.data]);
  useEffect(() => setFilter(""), [state.projectId]);
  // The open project may be far down a long library.
  useEffect(() => {
    if (loaded)
      rows.current
        ?.querySelector(".selected")
        ?.scrollIntoView({ block: "nearest" });
  }, [loaded, state.projectId]);
  const listed = (query.data ?? []).filter((p) =>
    p.name.toLowerCase().includes(wanted.trim().toLowerCase()),
  );
  const files = project.data?.binaries ?? [];
  const visible = files
    .filter((b) =>
      [b.name, b.sha256, b.metadata?.format ?? ""].some((s) =>
        s.toLowerCase().includes(filter.trim().toLowerCase()),
      ),
    )
    .reverse();
  return (
    <div className="projects-page scroll-pane">
      <div className="library-header">
        <OwlScene />
        <div className="library-title">
          <h1>Projects</h1>
          <p>Local files, code and notes</p>
        </div>
        <div className="library-actions">
          <button
            disabled={restore.isPending}
            onClick={() => input.current?.click()}
          >
            <FolderOpen size={15} />
            {restore.isPending ? "Opening project…" : "Open portable project"}
          </button>
          <input
            ref={input}
            type="file"
            className="file-input"
            accept=".json"
            aria-label="Open portable project file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) restore.mutate(file);
              e.target.value = "";
            }}
          />
          <button className="primary" onClick={onCreate}>
            <Plus size={15} /> New project
          </button>
        </div>
      </div>
      {query.isPending ? (
        <Loading>Opening project library…</Loading>
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : query.data.length ? (
        <div className="project-columns">
          <div className="project-list">
            <div className="pane-heading">
              Library <span>{query.data.length}</span>
            </div>
            {query.data.length > 7 && (
              <label className="search-field">
                <Search size={15} />
                <input
                  type="search"
                  aria-label="Filter projects"
                  value={wanted}
                  placeholder="Project name"
                  onChange={(e) => setWanted(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && listed.length)
                      state.set({ projectId: listed[0].id });
                    if (e.key === "Escape") setWanted("");
                  }}
                />
              </label>
            )}
            <div className="project-rows" ref={rows}>
              {!listed.length && (
                <p className="list-empty">No matching projects.</p>
              )}
              {listed.map((p) => (
                <button
                  key={p.id}
                  className={`project-row ${state.projectId === p.id ? "selected" : ""}`}
                  onClick={() => state.set({ projectId: p.id })}
                >
                  <FolderOpen size={19} />
                  <span>
                    <strong>{p.name}</strong>
                    <small>
                      {p.binary_count}{" "}
                      {p.binary_count === 1 ? "binary" : "binaries"} ·{" "}
                      {new Date(p.created * 1000).toLocaleDateString()}
                    </small>
                  </span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          </div>
          <section className="project-detail">
            <div className="section-heading">
              <h2>{project.data?.name || "Select a project"}</h2>
              {state.projectId && (
                <button onClick={onImport}>
                  <Upload size={14} /> Import binary
                </button>
              )}
            </div>
            {project.isPending ? (
              <Loading>Opening files…</Loading>
            ) : project.isError ? (
              <ErrorState
                error={project.error}
                retry={() => project.refetch()}
              />
            ) : files.length ? (
              <div>
                <label className="search-field">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="Filter binaries"
                    value={filter}
                    placeholder="Filename, format or SHA-256"
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </label>
                {!visible.length && (
                  <p className="list-empty">No matching files.</p>
                )}
                {visible.map((b) => (
                  <button
                    key={b.id}
                    className="binary-row"
                    onClick={() =>
                      b.id === state.binaryId
                        ? state.set({ view: "workspace" })
                        : state.selectBinary(b.id)
                    }
                  >
                    <FileCode2 size={21} />
                    <span>
                      <strong>{b.name}</strong>
                      <small>
                        {b.metadata?.format || "Executable"} · {bytes(b.size)} ·{" "}
                        {b.sha256.slice(0, 12)}
                      </small>
                    </span>
                    <Status value={b.status} />
                    <ArrowUpRight size={16} />
                  </button>
                ))}
              </div>
            ) : (
              <Empty title="No binaries in this project">
                Import a file to create your first analysis.
              </Empty>
            )}
          </section>
        </div>
      ) : (
        <Empty
          title="Your research starts here"
          action={
            <div className="empty-actions">
              <button className="primary" onClick={onImport}>
                <Upload size={14} /> Import binary
              </button>
              <button onClick={onCreate}>
                <Plus size={14} /> Create a project
              </button>
            </div>
          }
        >
          Drop an ELF, PE or Mach-O file anywhere in this window. Analysis runs
          locally.
        </Empty>
      )}
      <footer className="library-credit">
        Made by {about.author} · Support - {about.support}
      </footer>
    </div>
  );
}
