import { useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { Icon } from "@editor/ui/Icon";
import { formatFileSize } from "@editor/utils/fileUtils";
import {
  PreciseNumber,
  flattenJson,
  type JsonRow,
} from "@editor/components/viewer/nonpdf/jsonRows";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";

const ROW_HEIGHT = 24;
const DEFAULT_OPEN_DEPTH = 2;
const MAX_VALUE_CHARS = 1_000;
const LITERAL_KINDS: Record<string, string> = {
  string: "string",
  number: "number",
};

function JsonValue({ row }: { row: JsonRow }) {
  const { value, childCount } = row;
  if (value instanceof PreciseNumber) {
    return <span className="nonpdf-token--number">{value.source}</span>;
  }
  if (value !== null && typeof value === "object") {
    const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
    return (
      <span className="nonpdf-tree__summary">
        {childCount === 0
          ? `${open}${close}`
          : `${open} ${childCount} ${close}`}
      </span>
    );
  }
  const text = JSON.stringify(value);
  const kind = LITERAL_KINDS[typeof value] ?? "keyword";
  return (
    <span className={`nonpdf-token--${kind}`}>
      {text.length > MAX_VALUE_CHARS
        ? `${text.slice(0, MAX_VALUE_CHARS)}…`
        : text}
    </span>
  );
}

interface JsonTreeProps {
  value: unknown;
  fileSize: number;
  controls: ReactNode;
}

export function JsonTree({ value, fileSize, controls }: JsonTreeProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [openDepth, setOpenDepth] = useState(DEFAULT_OPEN_DEPTH);
  /** Nodes toggled away from what `openDepth` gives them. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());

  const isOpen = (path: string, depth: number) =>
    depth < openDepth !== toggled.has(path);
  const rows = useMemo(
    () => flattenJson(value, isOpen),
    [value, openDepth, toggled],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  const toggle = (path: string) =>
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const openTo = (depth: number) => {
    setOpenDepth(depth);
    setToggled(new Set());
  };

  return (
    <div className="nonpdf-view">
      <ViewerToolbar info={formatFileSize(fileSize)}>
        {controls}
        <BarButton
          icon="chevrons-up-down"
          label={t("viewer.nonPdf.expandAll", "Expand all")}
          onClick={() => openTo(Infinity)}
        />
        <BarButton
          icon="chevrons-down-up"
          label={t("viewer.nonPdf.collapseAll", "Collapse all")}
          onClick={() => openTo(1)}
        />
      </ViewerToolbar>
      <div
        ref={scrollRef}
        className="nonpdf-tree"
        data-testid="json-tree"
        tabIndex={0}
        role="region"
        aria-label={t("viewer.nonPdf.fileContents", "File contents")}
      >
        <div
          style={{ position: "relative", height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            const open = isOpen(row.path, row.depth);
            return (
              <div
                key={row.path}
                className="nonpdf-tree__row"
                style={{
                  transform: `translateY(${item.start}px)`,
                  paddingInlineStart: `${row.depth * 1.25 + 0.75}rem`,
                }}
              >
                {row.childCount > 0 ? (
                  <button
                    type="button"
                    className="nonpdf-tree__toggle"
                    aria-expanded={open}
                    aria-label={
                      row.name ?? t("viewer.nonPdf.jsonRoot", "Document")
                    }
                    onClick={() => toggle(row.path)}
                  >
                    <Icon
                      name={open ? "chevron-down" : "chevron-right"}
                      size="1rem"
                    />
                  </button>
                ) : (
                  <span className="nonpdf-tree__toggle" />
                )}
                {row.name !== null && (
                  <span>
                    <span className="nonpdf-token--property">{row.name}</span>:
                  </span>
                )}
                <JsonValue row={row} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
