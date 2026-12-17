import type { Availability } from "../../lib/availability";
import { DEMO_SCENES, sceneSample, type DemoScene } from "../../lib/demoScenes";
import { kindLabel, modeInfo } from "../../lib/modes";
import type { ModeId, Sample } from "../../types";
import { Badge } from "../common/Badge";

interface Props {
  open: boolean;
  samples: Sample[];
  availability: (m: ModeId) => Availability;
  onClose: () => void;
  onPlay: (scene: DemoScene) => void;
}

function blockedReason(scene: DemoScene, samples: Sample[], availability: Props["availability"]): string | null {
  if (scene.view) return null;
  if (!sceneSample(scene, samples)) return `Sample "${scene.sample}" is missing`;
  for (const m of [scene.mode, scene.compareWith].filter(Boolean) as ModeId[]) {
    const a = availability(m);
    if (!a.available) return `Precomputed only. Live ${modeInfo(m).label} needs: ${a.reason}`;
  }
  return null;
}

function SceneCard({ index, scene, blocked, onPlay }: { index: number; scene: DemoScene; blocked: string | null; onPlay: () => void }) {
  const modes = [scene.mode, scene.compareWith].filter(Boolean) as ModeId[];
  return (
    <li className={`scene ${blocked ? "blocked" : ""}`}>
      <div className="scene-num">{index + 1}</div>
      <div className="scene-body">
        <strong>{scene.title}</strong>
        <p>{scene.say}</p>
        <div className="scene-meta">
          {scene.sample && <span className="tag">{scene.sample}</span>}
          {scene.view && <Badge tone="neutral">{{ schemas: "Schemas view", architecture: "Architecture view", features: "Features view" }[scene.view]}</Badge>}
          {modes.map((m) => (
            <Badge key={m} tone={modeInfo(m).kind}>
              {modeInfo(m).label} {kindLabel(modeInfo(m).kind)}
            </Badge>
          ))}
          {scene.runtime === "browser" && <Badge tone="local">in browser</Badge>}
        </div>
        {blocked && <div className="mode-reason">{blocked}</div>}
      </div>
      <button type="button" className="btn btn-primary btn-sm" onClick={onPlay} title={blocked ?? undefined}>
        Load
      </button>
    </li>
  );
}

export function DemoDrawer({ open, samples, availability, onClose, onPlay }: Props) {
  return (
    <>
      {open && <div className="scrim" onClick={onClose} />}
      <aside className={`drawer ${open ? "open" : ""}`} aria-hidden={!open}>
        <div className="drawer-head">
          <h2>Demo script</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted">Each scene loads the sample and mode(s). Precomputed results show instantly; press Run to go live.</p>
        <ol className="scenes">
          {DEMO_SCENES.map((s, i) => (
            <SceneCard key={i} index={i} scene={s} blocked={blockedReason(s, samples, availability)} onPlay={() => onPlay(s)} />
          ))}
        </ol>
      </aside>
    </>
  );
}
