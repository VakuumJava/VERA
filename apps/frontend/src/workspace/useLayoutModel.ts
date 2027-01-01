import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Model, type IJsonModel } from "flexlayout-react";
import { api } from "../lib/api";
import { notify, reason } from "../lib/notice";
import { useProject } from "../lib/queries";
import { useWorkspace } from "../lib/store";
import { arrangement, savedLayout } from "./arrange";

function restore(layout?: IJsonModel | null) {
  try {
    if (layout?.global) return Model.fromJson(savedLayout(layout));
  } catch {
    // A layout from another version starts over.
  }
  return Model.fromJson(arrangement("read"));
}

/** The arrangement of the panels. Each project keeps its own. */
export function useLayoutModel() {
  const projectId = useWorkspace((s) => s.projectId);
  const project = useProject().data;
  const kept = useRef<{ project: string | null; model: Model } | null>(null);
  const [revision, setRevision] = useState(0);
  const model = useMemo(() => {
    if (kept.current?.project === projectId) return kept.current.model;
    const next = restore(project?.layout as IJsonModel | null | undefined);
    kept.current = { project: project?.id ?? null, model: next };
    return next;
  }, [projectId, project, revision]);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = useCallback(
    (layout: IJsonModel) => {
      clearTimeout(timer.current);
      if (!projectId) return;
      timer.current = setTimeout(() => {
        void api(`/projects/${projectId}/layout`, {
          method: "PUT",
          body: JSON.stringify({ layout }),
        }).catch((error) =>
          notify(`Layout could not be saved: ${reason(error)}`),
        );
      }, 700);
    },
    [projectId],
  );
  const replace = (next: Model) => {
    kept.current = { project: kept.current?.project ?? null, model: next };
    setRevision((n) => n + 1);
    save(next.toJson());
  };
  return { model, save, replace };
}
