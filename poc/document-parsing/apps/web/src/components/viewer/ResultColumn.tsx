import type { LoadedPdf } from "../../hooks/usePdf";
import type { RunState } from "../../hooks/useRunner";
import { orderSequences, type ViewOptions } from "../../lib/viewModel";
import type { FocusTarget, RunSettings } from "../../types";
import { Empty } from "../common/Feedback";
import { ColumnHeader } from "./ColumnHeader";
import { Legend } from "./Legend";
import { PdfViewer } from "./PdfViewer";
import { RunStatus } from "./RunStatus";
import { ViewerToolbar } from "./ViewerToolbar";

interface Props {
  slot: string | null;
  settings: RunSettings;
  state: RunState;
  loaded: LoadedPdf | null;
  pdfError: string | null;
  placeholder: string;
  view: ViewOptions;
  onView: (v: ViewOptions) => void;
  selectedId: string | null;
  focus: FocusTarget | null;
  active: boolean;
  runBlocked: string | null;
  onActivate?: () => void;
  onSelect: (id: string) => void;
  onRunLive: () => void;
  onScrollEl?: (el: HTMLDivElement | null) => void;
}

function toggle(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

export function ResultColumn(p: Props) {
  const doc = p.state.doc;
  return (
    <div className={`result-column ${p.active ? "active" : ""}`}>
      <ColumnHeader slot={p.slot} settings={p.settings} state={p.state} active={p.active} onActivate={p.onActivate} onRunLive={p.onRunLive} runBlocked={p.runBlocked} />
      <ViewerToolbar view={p.view} onView={p.onView} orderKeys={Object.keys(orderSequences(doc))} />
      {doc && <Legend doc={doc} view={p.view} onToggle={(k) => p.onView({ ...p.view, hidden: toggle(p.view.hidden, k) })} />}
      <RunStatus state={p.state} onRetry={p.onRunLive} />
      {p.pdfError && <Empty>{p.pdfError}</Empty>}
      {!p.loaded && !p.pdfError && <Empty>{p.placeholder}</Empty>}
      {p.loaded && (
        <PdfViewer loaded={p.loaded} doc={doc} view={p.view} selectedId={p.selectedId} focus={p.focus} onSelect={p.onSelect} onScrollEl={p.onScrollEl} />
      )}
    </div>
  );
}
