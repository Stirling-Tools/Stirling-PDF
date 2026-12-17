import { useCallback, useRef, useState } from "react";
import { ApiError, fetchPrecomputed, parseOnServer } from "../api/client";
import { runsInBrowser } from "../lib/modes";
import { normalizeDoc } from "../lib/normalize";
import type { RunSettings, StirlingDocument } from "../types";
import { parseInBrowser } from "./browserParse";

export interface RunState {
  status: "idle" | "loading" | "done" | "error";
  settings: RunSettings | null;
  doc: StirlingDocument | null;
  precomputed: boolean;
  local: boolean;
  error: { message: string; detail?: string } | null;
  progress: { page: number; total: number } | null;
  startedAt: number | null;
  clientMs: number | null;
}

const IDLE: RunState = {
  status: "idle",
  settings: null,
  doc: null,
  precomputed: false,
  local: false,
  error: null,
  progress: null,
  startedAt: null,
  clientMs: null,
};

function toError(err: unknown): RunState["error"] {
  if (err instanceof ApiError) return { message: err.message, detail: err.detail };
  return { message: err instanceof Error ? err.message : String(err) };
}

export interface Runner {
  state: RunState;
  runLive: (bytes: Uint8Array, name: string, s: RunSettings) => void;
  showPrecomputed: (sampleId: string, s: RunSettings, onMiss?: () => void) => void;
  clear: () => void;
}

export function useRunner(): Runner {
  const [state, setState] = useState<RunState>(IDLE);
  const token = useRef(0);
  const cancel = useRef<() => void>(() => {});

  // Each start bumps the token so late answers from an older run are dropped.
  const begin = useCallback(() => {
    cancel.current();
    const my = ++token.current;
    return { my, live: () => my === token.current };
  }, []);

  const clear = useCallback(() => {
    begin();
    setState(IDLE);
  }, [begin]);

  const showPrecomputed = useCallback(
    (sampleId: string, s: RunSettings, onMiss?: () => void) => {
      const { live } = begin();
      const ctrl = new AbortController();
      cancel.current = () => ctrl.abort();
      setState({ ...IDLE, settings: s });
      fetchPrecomputed(sampleId, s, ctrl.signal)
        .then((doc) => {
          if (!live()) return;
          if (doc) setState({ ...IDLE, status: "done", settings: s, doc: normalizeDoc(doc), precomputed: true });
          else onMiss?.();
        })
        .catch(() => live() && onMiss?.());
    },
    [begin],
  );

  const runLive = useCallback(
    (bytes: Uint8Array, name: string, s: RunSettings) => {
      const { live } = begin();
      const local = runsInBrowser(s);
      const startedAt = performance.now();
      setState({ ...IDLE, status: "loading", settings: s, local, startedAt });
      const onPage = (page: number, total: number) => live() && setState((p) => ({ ...p, progress: { page, total } }));
      const job = local ? parseInBrowser(bytes, onPage) : serverJob(bytes, name, s);
      cancel.current = job.cancel;
      job.promise
        .then((doc) => live() && setState({ ...IDLE, status: "done", settings: s, doc: normalizeDoc(doc), local, clientMs: performance.now() - startedAt }))
        .catch((err) => live() && setState({ ...IDLE, status: "error", settings: s, local, error: toError(err) }));
    },
    [begin],
  );

  return { state, runLive, showPrecomputed, clear };
}

function serverJob(bytes: Uint8Array, name: string, s: RunSettings) {
  const ctrl = new AbortController();
  return { promise: parseOnServer(bytes, name, s, ctrl.signal), cancel: () => ctrl.abort() };
}
