import type { ComponentType, ReactNode } from "react";
import { normalizeFacts } from "../../lib/facts";
import type { StirlingDocument } from "../../types";
import { Empty } from "../common/Feedback";
import { BlocksTab } from "./BlocksTab";
import { ChunksTab } from "./ChunksTab";
import { FactsTab } from "./FactsTab";
import { FieldsTab } from "./FieldsTab";
import { JsonTab } from "./JsonTab";
import { MarkdownTab } from "./MarkdownTab";
import { RunTab } from "./RunTab";
import { TablesTab } from "./TablesTab";
import type { TabProps } from "./tabTypes";

export type TabId = "blocks" | "tables" | "fields" | "facts" | "markdown" | "chunks" | "json" | "run";

interface TabDef {
  id: TabId;
  label: string;
  Component: ComponentType<TabProps>;
  count?: (d: StirlingDocument) => number | null;
  alert?: (d: StirlingDocument) => boolean;
}

const TABS: TabDef[] = [
  { id: "blocks", label: "Blocks", Component: BlocksTab, count: (d) => d.blocks.length },
  { id: "tables", label: "Tables", Component: TablesTab, count: (d) => d.blocks.filter((b) => b.type === "table").length },
  { id: "fields", label: "Fields", Component: FieldsTab, count: (d) => Object.keys(d.fields ?? {}).length + normalizeFacts(d.facts).formFields.length },
  { id: "facts", label: "PDF facts", Component: FactsTab, alert: (d) => normalizeFacts(d.facts).hiddenText.length > 0 },
  { id: "markdown", label: "Markdown", Component: MarkdownTab },
  { id: "chunks", label: "Chunks", Component: ChunksTab },
  { id: "json", label: "JSON", Component: JsonTab },
  { id: "run", label: "Run", Component: RunTab },
];

interface Props extends Omit<TabProps, "doc"> {
  doc: StirlingDocument | null;
  tab: TabId;
  onTab: (t: TabId) => void;
  header?: ReactNode;
}

export function RightPanel({ doc, tab, onTab, header, ...rest }: Props) {
  const active = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <aside className="panel">
      {header && <div className="panel-title">{header}</div>}
      <nav className="tabs" role="tablist">
        {TABS.map((t) => {
          const n = doc && t.count ? t.count(doc) : null;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? "active" : ""} onClick={() => onTab(t.id)}>
              {t.label}
              {n !== null && <span className="tab-count">{n}</span>}
              {doc && t.alert?.(doc) && <span className="tab-alert" title="Warnings" />}
            </button>
          );
        })}
      </nav>
      <div className="panel-body">{doc ? <active.Component doc={doc} {...rest} /> : <Empty>Run a mode to see what was extracted.</Empty>}</div>
    </aside>
  );
}
