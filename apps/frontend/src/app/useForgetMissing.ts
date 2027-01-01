import { useEffect } from "react";
import { ApiError } from "../lib/api";
import { useBinary, useProject } from "../lib/queries";
import { useWorkspace } from "../lib/store";

const missing = (error: Error | null) =>
  error instanceof ApiError && error.status === 404;

/** The data folder can be another one than last time. What is gone is forgotten, not shown as an error. */
export function useForgetMissing() {
  const set = useWorkspace((s) => s.set);
  const noProject = missing(useProject().error);
  const noBinary = missing(useBinary().error);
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
