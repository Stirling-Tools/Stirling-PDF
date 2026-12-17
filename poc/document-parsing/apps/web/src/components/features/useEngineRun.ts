import { useCallback, useState } from "react";

export interface EngineRun<T> {
  result: T | null;
  source: "live" | "precomputed" | null;
  busy: boolean;
  error: string | null;
  run: (job: () => Promise<T>, source?: "live" | "precomputed") => Promise<void>;
  reset: () => void;
}

// One engine call at a time per demo, with where the result came from.
export function useEngineRun<T>(): EngineRun<T> {
  const [state, setState] = useState<Omit<EngineRun<T>, "run" | "reset">>({ result: null, source: null, busy: false, error: null });
  const run = useCallback(async (job: () => Promise<T>, source: "live" | "precomputed" = "live") => {
    setState({ result: null, source: null, busy: true, error: null });
    try {
      const result = await job();
      setState({ result, source: result ? source : null, busy: false, error: null });
    } catch (e) {
      setState({ result: null, source: null, busy: false, error: (e as Error).message });
    }
  }, []);
  const reset = useCallback(() => setState({ result: null, source: null, busy: false, error: null }), []);
  return { ...state, run, reset };
}
