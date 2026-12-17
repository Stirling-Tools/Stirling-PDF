import { useElapsed } from "../../hooks/useSmallHooks";
import type { RunState } from "../../hooks/useRunner";
import { formatMs } from "../../lib/format";
import { ErrorNotice, ProgressBar } from "../common/Feedback";

function Loading({ state }: { state: RunState }) {
  const elapsed = useElapsed(state.startedAt);
  const p = state.progress;
  const text = p ? `Parsing page ${p.page} of ${p.total}` : state.local ? "Starting the browser parser" : "Waiting for the server";
  return (
    <div className="run-status">
      <div className="run-status-line">
        <span className="spinner" aria-hidden />
        {text}
        <span className="muted">{formatMs(elapsed)}</span>
      </div>
      <ProgressBar value={p ? p.page / Math.max(1, p.total) : null} />
    </div>
  );
}

export function RunStatus({ state, onRetry }: { state: RunState; onRetry: () => void }) {
  if (state.status === "loading") return <Loading state={state} />;
  if (state.status === "error" && state.error) return <ErrorNotice title={state.error.message} detail={state.error.detail} onRetry={onRetry} />;
  return null;
}
