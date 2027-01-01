import { useCallback, useEffect, useRef, useState } from "react";
import { LatestRequest } from "../crypto/pipelineDraft";

// Ignore late completions even when the browser finishes a response after abort.
export function useLocalJob<T>(initial?: T) {
  const job = useRef(new LatestRequest());
  const [result, setResult] = useState<T | null>(initial ?? null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const reset = useCallback(() => {
    job.current.cancel();
    setResult(null);
    setError(null);
    setBusy(false);
  }, []);
  const run = useCallback(
    async (load: (signal: AbortSignal) => Promise<T>) => {
      reset();
      const current = job.current.begin();
      setBusy(true);
      try {
        const data = await load(current.signal);
        if (job.current.accepts(current)) setResult(data);
      } catch (e) {
        if (job.current.accepts(current))
          setError(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (job.current.accepts(current)) setBusy(false);
      }
    },
    [reset],
  );
  useEffect(() => () => job.current.cancel(), []);
  return { result, busy, error, reset, run };
}
