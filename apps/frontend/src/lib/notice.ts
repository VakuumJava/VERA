import { useWorkspace } from "./store";

export const reason = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Shows one line at the bottom of the window. */
export const notify = (notice: string) =>
  useWorkspace.getState().set({ notice });

export const notifyError = (error: unknown) => notify(reason(error));
