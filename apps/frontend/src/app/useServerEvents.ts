import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { events } from "../lib/api";

/** Reloads what the analysis service reports as changed. */
export function useServerEvents() {
  const client = useQueryClient();
  useEffect(() => {
    const reload = (...keys: unknown[][]) => {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    try {
      stop = events(({ type, binary_id: id }) => {
        if (type === "job") reload(["jobs"]);
        else if (type === "review") reload(["review", id], ["jobs"]);
        else if (type === "binary")
          reload(
            ["binary", id],
            ["functions", id],
            ["function", id],
            ["intelligence", id],
            ["project"],
          );
      });
    } catch {
      retry = setTimeout(() => reload(["health"]), 5000);
    }
    return () => {
      stop?.();
      clearTimeout(retry);
    };
  }, [client]);
}
