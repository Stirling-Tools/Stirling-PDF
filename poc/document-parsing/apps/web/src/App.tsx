import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DemoDrawer } from "./components/demo/DemoDrawer";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { ErrorNotice } from "./components/common/Feedback";
import { Segmented } from "./components/common/Segmented";
import { RightPanel, type TabId } from "./components/panel/RightPanel";
import type { JumpTarget } from "./components/panel/tabTypes";
import { SampleRail } from "./components/rail/SampleRail";
import { TopBar, type CompareSettings } from "./components/topbar/TopBar";
import { ArchitectureView } from "./components/architecture/ArchitectureView";
import { FeaturesView } from "./components/features/FeaturesView";
import { SchemasView } from "./components/schemas/SchemasView";
import { ResultColumn } from "./components/viewer/ResultColumn";
import { useBootData } from "./hooks/useBootData";
import { useHashView } from "./hooks/useHashView";
import { usePdf } from "./hooks/usePdf";
import { useRunner, type Runner } from "./hooks/useRunner";
import { useSyncedScroll } from "./hooks/useSmallHooks";
import { useSource } from "./hooks/useSource";
import { modeAvailability, runAvailability } from "./lib/availability";
import { sceneSample, type DemoScene } from "./lib/demoScenes";
import { baseName } from "./lib/format";
import { describeRun } from "./lib/modes";
import { sampleToSwitch } from "./lib/sampleFit";
import { DEFAULT_VIEW, type ViewOptions } from "./lib/viewModel";
import type { FocusTarget, ModeId, RunSettings } from "./types";

const SLOTS = ["A", "B"];

// Resets a side whenever the PDF or settings change; samples show their precomputed result if any.
function useShowPrecomputed(runner: Runner, bytes: Uint8Array | null, sampleId: string | null, s: RunSettings, enabled: boolean, onMiss: () => void): void {
  const { showPrecomputed, clear } = runner;
  useEffect(() => {
    if (enabled && sampleId) showPrecomputed(sampleId, s, onMiss);
    else clear();
  }, [bytes, sampleId, s.mode, s.runtime, s.layoutModel, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function App() {
  const boot = useBootData();
  const src = useSource();
  const { loaded, error: pdfError } = usePdf(src.bytes);
  const [settings, setSettings] = useState<RunSettings>({ mode: "fast", runtime: "browser", layoutModel: "heron" });
  const [compare, setCompare] = useState<CompareSettings>({ enabled: false, mode: "auto" });
  const [view, setView] = useState<ViewOptions>(DEFAULT_VIEW);
  const [selected, setSelected] = useState<{ side: number; id: string } | null>(null);
  const [focus, setFocus] = useState<FocusTarget | null>(null);
  const [activeSide, setActiveSide] = useState(0);
  const [tab, setTab] = useState<TabId>("blocks");
  const [demoOpen, setDemoOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [hv, setHv] = useHashView();
  const [scrollA, setScrollA] = useState<HTMLDivElement | null>(null);
  const [scrollB, setScrollB] = useState<HTMLDivElement | null>(null);

  const runners = [useRunner(), useRunner()];
  const settingsB = useMemo(() => ({ ...settings, mode: compare.mode }), [settings, compare.mode]);
  const sides = compare.enabled ? [settings, settingsB] : [settings];
  const sampleId = src.source?.kind === "sample" ? src.source.id : null;
  // Demo scenes run live when a side has no precomputed result.
  const autoRun = useRef(new Set<string>());
  const runIfPending = (i: number, s: RunSettings) => () => autoRun.current.delete(`${sampleId}|${s.mode}`) && runSide(i);
  useShowPrecomputed(runners[0], src.bytes, sampleId, settings, true, runIfPending(0, settings));
  useShowPrecomputed(runners[1], src.bytes, sampleId, settingsB, compare.enabled, runIfPending(1, settingsB));
  useSyncedScroll(scrollA, scrollB, compare.enabled);

  const availability = useCallback((m: ModeId) => modeAvailability(boot.caps, boot.capsError, m), [boot.caps, boot.capsError]);
  const blockedFor = (s: RunSettings) => {
    if (!src.bytes) return "Pick a sample or upload a PDF first";
    const a = runAvailability(boot.caps, boot.capsError, s);
    return a.available ? null : (a.reason ?? "Unavailable");
  };
  const runBlocked = sides.map(blockedFor).find(Boolean) ?? null;

  const runSide = (i: number) => src.bytes && runners[i].runLive(src.bytes, src.source?.name ?? "upload.pdf", sides[i]);
  const runAll = () => sides.forEach((_, i) => runSide(i));

  const jump = useCallback(
    (t: JumpTarget) => {
      setFocus({ ...t, nonce: Date.now() });
      if (t.blockId) setSelected({ side: activeSide, id: t.blockId });
    },
    [activeSide],
  );

  // Mode picks switch to a sample that suits the mode; uploads and fitting samples stay put.
  const changeSettings = (next: RunSettings) => {
    if (next.mode !== settings.mode && src.source?.kind !== "upload") {
      const better = sampleToSwitch(boot.samples, sampleId, next.mode);
      if (better) void src.pickSample(better);
    }
    setSettings(next);
  };

  const playScene = async (scene: DemoScene) => {
    if (scene.view) {
      setDemoOpen(false);
      return setHv({ view: scene.view, engine: scene.schemaEngine ?? null });
    }
    const sample = boot.samples && sceneSample(scene, boot.samples);
    const mode = scene.mode;
    if (!sample || !mode) return;
    setDemoOpen(false);
    setHv({ view: "parse", engine: null });
    autoRun.current = new Set([mode, scene.compareWith].filter(Boolean).map((m) => `${sample.id}|${m}`));
    setSettings((s) => ({ mode, runtime: scene.runtime ?? s.runtime, layoutModel: scene.layoutModel ?? s.layoutModel }));
    setCompare((c) => ({ enabled: !!scene.compareWith, mode: scene.compareWith ?? c.mode }));
    setView((v) => ({ ...v, showOrder: mode === "order" }));
    setActiveSide(0);
    if (scene.tab) setTab(scene.tab as TabId);
    await src.pickSample(sample);
  };

  const activeDoc = runners[compare.enabled ? activeSide : 0].state.doc;
  const placeholder = src.loading ? "Loading PDF..." : src.bytes ? "Opening PDF..." : "Pick a sample on the left or upload a PDF.";
  const panelHeader = compare.enabled ? (
    <Segmented size="sm" label="Panel shows" value={String(activeSide)} onChange={(v) => setActiveSide(Number(v))} options={sides.map((s, i) => ({ id: String(i), label: `${SLOTS[i]}: ${describeRun(s)}` }))} />
  ) : null;

  return (
    <div className="app">
      <TopBar view={hv.view} onView={(view) => setHv({ view, engine: null })} settings={settings} onSettings={changeSettings} compare={compare} onCompare={setCompare} availability={availability} runBlocked={runBlocked} running={runners.some((r) => r.state.status === "loading")} onRun={runAll} onDemo={() => setDemoOpen(true)} />
      {hv.view === "architecture" ? (
        <ErrorBoundary label="architecture" resetKey={hv.engine}>
          <ArchitectureView section={hv.engine} onSection={(engine) => setHv({ view: "architecture", engine })} onFeature={(engine) => setHv({ view: "features", engine })} onGaps={() => (setHv({ view: "schemas", engine: null }), setTimeout(() => document.querySelector(".gap-card")?.scrollIntoView(), 80))} />
        </ErrorBoundary>
      ) : hv.view === "features" ? (
        <ErrorBoundary label="features" resetKey={hv.engine}>
          <FeaturesView feature={hv.engine} onFeature={(engine) => setHv({ view: "features", engine })} samples={boot.samples ?? []} caps={boot.caps} capsError={boot.capsError} />
        </ErrorBoundary>
      ) : hv.view === "schemas" ? (
        <ErrorBoundary label="schemas" resetKey={hv.engine}>
          <SchemasView engine={hv.engine} models={boot.caps?.models ?? []} onEngine={(engine) => setHv({ view: "schemas", engine })} />
        </ErrorBoundary>
      ) : (
      <main className="main">
        <SampleRail samples={boot.samples} error={boot.samplesError} selectedId={sampleId} uploadName={src.source?.kind === "upload" ? src.source.name : null} mode={settings.mode} showAll={showAll} onShowAll={setShowAll} onPick={src.pickSample} onUpload={src.upload} />
        <section className={`centre ${compare.enabled ? "compare" : ""}`}>
          {src.error && <ErrorNotice title={src.error} />}
          <div className="columns">
            {sides.map((s, i) => (
              <ErrorBoundary key={i} label="viewer" resetKey={runners[i].state.doc}>
              <ResultColumn
                slot={compare.enabled ? SLOTS[i] : null}
                settings={s}
                state={runners[i].state}
                loaded={loaded}
                pdfError={pdfError}
                placeholder={placeholder}
                view={view}
                onView={setView}
                selectedId={selected?.side === i ? selected.id : null}
                focus={focus}
                active={compare.enabled && activeSide === i}
                runBlocked={blockedFor(s)}
                onActivate={() => setActiveSide(i)}
                onSelect={(id) => (setSelected({ side: i, id }), setActiveSide(i))}
                onRunLive={() => runSide(i)}
                onScrollEl={i === 0 ? setScrollA : setScrollB}
              />
              </ErrorBoundary>
            ))}
          </div>
        </section>
        <ErrorBoundary label="panel" resetKey={activeDoc}>
        <RightPanel doc={activeDoc} tab={tab} onTab={setTab} header={panelHeader} fileBase={baseName(src.source?.name ?? "document")} selectedId={selected?.side === activeSide ? selected.id : null} onJump={jump} />
        </ErrorBoundary>
      </main>
      )}
      <DemoDrawer open={demoOpen} samples={boot.samples ?? []} availability={availability} onClose={() => setDemoOpen(false)} onPlay={playScene} />
    </div>
  );
}
