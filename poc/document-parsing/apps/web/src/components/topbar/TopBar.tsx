import type { TopView } from "../../hooks/useHashView";
import type { Availability } from "../../lib/availability";
import { LAYOUT_MODELS, modeInfo } from "../../lib/modes";
import type { LayoutModel, ModeId, RunSettings, Runtime } from "../../types";
import { Badge } from "../common/Badge";
import { Segmented } from "../common/Segmented";
import { ModeMenu } from "./ModeMenu";

export interface CompareSettings {
  enabled: boolean;
  mode: ModeId;
}

interface Props {
  settings: RunSettings;
  onSettings: (s: RunSettings) => void;
  compare: CompareSettings;
  onCompare: (c: CompareSettings) => void;
  availability: (m: ModeId) => Availability;
  runBlocked: string | null;
  running: boolean;
  onRun: () => void;
  onDemo: () => void;
  view: TopView;
  onView: (v: TopView) => void;
}

const VIEWS = [
  { id: "parse" as TopView, label: "Parse" },
  { id: "schemas" as TopView, label: "Schemas" },
  { id: "architecture" as TopView, label: "Architecture" },
  { id: "features" as TopView, label: "Features" },
];

const RUNTIMES = [
  { id: "browser" as Runtime, label: "Browser" },
  { id: "server" as Runtime, label: "Server" },
];

function usesLayout(s: RunSettings, c: CompareSettings): boolean {
  return [s.mode, c.enabled ? c.mode : null].some((m) => m && (modeInfo(m).usesLayoutModel || m === "auto"));
}

export function TopBar({ settings, onSettings, compare, onCompare, availability, runBlocked, running, onRun, onDemo, view, onView }: Props) {
  const set = (patch: Partial<RunSettings>) => onSettings({ ...settings, ...patch });
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">S</span>
        <div>
          <div className="brand-name">Stirling document parsing</div>
          <div className="brand-sub">Proof of concept</div>
        </div>
      </div>
      <Segmented<TopView> label="View" value={view} options={VIEWS} onChange={onView} />
      {view === "parse" && <ParseControls settings={settings} set={set} compare={compare} onCompare={onCompare} availability={availability} />}
      <div className="topbar-spacer" />
      <button type="button" className="btn btn-ghost" onClick={onDemo}>
        Demo script
      </button>
      {view === "parse" && (
        <button type="button" className="btn btn-primary btn-run" onClick={onRun} disabled={!!runBlocked || running} title={runBlocked ?? undefined}>
          {running ? "Running..." : compare.enabled ? "Run both" : "Run"}
        </button>
      )}
    </header>
  );
}

interface ControlProps {
  settings: RunSettings;
  set: (patch: Partial<RunSettings>) => void;
  compare: CompareSettings;
  onCompare: (c: CompareSettings) => void;
  availability: (m: ModeId) => Availability;
}

function ParseControls({ settings, set, compare, onCompare, availability }: ControlProps) {
  const showRuntime = settings.mode === "fast" || (compare.enabled && compare.mode === "fast");
  return (
    <>
      <ModeMenu label="Mode" value={settings.mode} onChange={(mode) => set({ mode })} availability={availability} />
      {showRuntime && (
        <div className="control">
          <span className="control-label">Fast runs in</span>
          <Segmented label="Fast runs in" value={settings.runtime} options={RUNTIMES} onChange={(runtime) => set({ runtime })} />
          {settings.runtime === "browser" && <Badge tone="local">stays on your device</Badge>}
        </div>
      )}
      {usesLayout(settings, compare) && (
        <div className="control">
          <span className="control-label">Layout model</span>
          <Segmented<LayoutModel> label="Layout model" value={settings.layoutModel} options={LAYOUT_MODELS} onChange={(layoutModel) => set({ layoutModel })} />
        </div>
      )}
      <div className="control compare-control">
        <label className="switch">
          <input type="checkbox" checked={compare.enabled} onChange={(e) => onCompare({ ...compare, enabled: e.target.checked })} />
          <span>Compare</span>
        </label>
        {compare.enabled && <ModeMenu label="vs" value={compare.mode} onChange={(mode) => onCompare({ ...compare, mode })} availability={availability} />}
      </div>
    </>
  );
}
