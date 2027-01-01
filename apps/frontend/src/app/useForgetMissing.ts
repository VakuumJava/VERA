import { useEffect } from "react";
import { ApiError } from "../lib/api";
import { useBinary, useProject } from "../lib/queries";
import { useWorkspace } from "../lib/store";

const missing = (error: Error | null) =>
  error instanceof ApiError && error.status === 404;

/** The data folder can be another one than last time. What is gone is forgotten, not shown as an error. */
export function useForgetMissing() {
  const set = useWorkspace((s) => s.set);
  const project = useProject();
  const noProject = missing(project.error);
  // The file is judged only inside a project that is still here, whichever answer comes first.
  const noBinary = missing(useBinary().error) && project.isSuccess;
  useEffect(() => {
    if (noProject)
      set({ projectId: null, notice: "The last project is no longer here." });
    else if (noBinary)
      set({
        binaryId: null,
        functionAddress: null,
        address: null,
        view: "projects",
        notice: "The last file is no longer in this project.",
      });
  }, [noProject, noBinary, set]);
}
