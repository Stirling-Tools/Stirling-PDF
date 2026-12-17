import type { RunState } from "../../hooks/useRunner";
import { formatMs } from "../../lib/format";
import { describeRun, kindLabel, modeInfo } from "../../lib/modes";
import type { RunSettings } from "../../types";
import { Badge } from "../common/Badge";

interface Props {
  slot: string | null;
  settings: RunSettings;
  state: RunState;
  active: boolean;
  onActivate?: () => void;
  onRunLive: () => void;
  runBlocked: string | null;
}

function RuntimeBadge({ settings }: { settings: RunSettings }) {
  if (settings.mode !== "fast") return <Badge>server</Badge>;
  return settings.runtime === "browser" ? <Badge tone="local">browser: stays on your device</Badge> : <Badge>server</Badge>;
}

function Stats({ state }: { state: RunState }) {
  const doc = state.doc;
  if (!doc) return null;
  const ms = doc.run?.totalMs ?? state.clientMs;
  const notes = doc.run?.notes ?? [];
  const schemaIssues = notes.some((n) => n.startsWith("Schema check"));
  return (
    <span className="column-stats">
      <span>{doc.blocks.length} blocks</span>
      <span>{doc.pages.length} pages</span>
      <span>{formatMs(ms)}</span>
      {notes.length > 0 && <Badge tone={schemaIssues ? "warn" : "neutral"} title={notes.join("\n")}>{notes.length} notes</Badge>}
    </span>
  );
}

export function ColumnHeader({ slot, settings, state, active, onActivate, onRunLive, runBlocked }: Props) {
  // The header describes what is on screen, which may be an older run than the picker.
  const shown = state.settings ?? settings;
  const info = modeInfo(shown.mode);
  return (
    <div className={`column-header ${active ? "active" : ""}`} onClick={onActivate}>
      {slot && <span className="slot">{slot}</span>}
      <span className="column-title">{describeRun(shown)}</span>
      <Badge tone={info.kind}>{kindLabel(info.kind)}</Badge>
      <RuntimeBadge settings={shown} />
      {state.precomputed && <Badge tone="precomputed">precomputed</Badge>}
      <Stats state={state} />
      {state.precomputed && (
        <button type="button" className="btn btn-sm" onClick={onRunLive} disabled={!!runBlocked} title={runBlocked ?? undefined}>
          Run live
        </button>
      )}
    </div>
  );
}
