import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { useIsPhone } from "@editor/hooks/useIsMobile";
import { formatFileSize } from "@editor/utils/fileUtils";
import { CopyTextButton } from "@editor/components/viewer/nonpdf/CopyTextButton";
import { FindBar, useFind } from "@editor/components/viewer/nonpdf/FindBar";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";
import { ViewerMessage } from "@editor/components/viewer/nonpdf/ViewerMessage";
import {
  tokenizeLine,
  type SyntaxLanguage,
} from "@editor/components/viewer/nonpdf/syntax";
import type { TextMatch } from "@editor/components/viewer/nonpdf/textSearch";

const LINE_HEIGHT = 21;
/** A minified file can be one line of many megabytes, which no browser lays out in time. */
const MAX_ROW_CHARS = 5_000;

interface CodeRow {
  text: string;
  /** 1-based, or null where a long line carries on from the row above. */
  lineNumber: number | null;
}

export function toRows(text: string): CodeRow[] {
  const rows: CodeRow[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    for (let at = 0; at === 0 || at < line.length; at += MAX_ROW_CHARS) {
      rows.push({
        text: line.slice(at, at + MAX_ROW_CHARS),
        lineNumber: at === 0 ? index + 1 : null,
      });
    }
  });
  return rows;
}

interface HighlightedMatch extends TextMatch {
  active: boolean;
}

function renderLine(
  text: string,
  language: SyntaxLanguage | undefined,
  matches: HighlightedMatch[],
): ReactNode {
  if (!text) return "\u200B";
  let offset = 0;
  return tokenizeLine(text, language).map((token, index) => {
    const start = offset;
    const end = (offset += token.text.length);
    const pieces: ReactNode[] = [];
    let at = start;
    for (const match of matches) {
      const from = Math.max(match.start, at);
      const to = Math.min(match.end, end);
      if (from >= to) continue;
      if (from > at) pieces.push(text.slice(at, from));
      pieces.push(
        <mark
          key={from}
          className="nonpdf-match"
          data-active={match.active || undefined}
        >
          {text.slice(from, to)}
        </mark>,
      );
      at = to;
    }
    if (at < end) pieces.push(text.slice(at, end));
    return (
      <span key={index} className={token.kind && `nonpdf-token--${token.kind}`}>
        {pieces}
      </span>
    );
  });
}

interface CodeViewProps {
  text: string;
  fileSize: number;
  language?: SyntaxLanguage;
  /** Shown before the shared controls, e.g. a formatted/source switch. */
  controls?: ReactNode;
  /** A strip between the toolbar and the text. */
  notice?: ReactNode;
}

/** Virtualised read-only text with find, wrapping, line numbers and copy. */
export function CodeView({
  text,
  fileSize,
  language,
  controls,
  notice,
}: CodeViewProps) {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [wrap, setWrap] = useState(true);
  const [showLineNumbers, setShowLineNumbers] = useState(true);

  const rows = useMemo(() => toRows(text), [text]);
  const lineCount = useMemo(
    () => rows.reduce((n, row) => (row.lineNumber === null ? n : n + 1), 0),
    [rows],
  );
  const find = useFind(
    rows.length,
    useCallback((index: number) => rows[index].text, [rows]),
  );
  const activeMatch = find.matches[find.active];

  const matchesByRow = useMemo(() => {
    const byRow = new Map<number, TextMatch[]>();
    for (const match of find.matches) {
      const list = byRow.get(match.item);
      if (list) list.push(match);
      else byRow.set(match.item, [match]);
    }
    return byRow;
  }, [find.matches]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => LINE_HEIGHT,
    overscan: 20,
  });

  useEffect(() => {
    if (activeMatch) {
      virtualizer.scrollToIndex(activeMatch.item, { align: "center" });
    }
  }, [activeMatch, virtualizer]);

  useEffect(() => {
    virtualizer.measure();
  }, [wrap, showLineNumbers, virtualizer]);

  return (
    <div className="nonpdf-view">
      <ViewerToolbar
        info={t("viewer.nonPdf.textStats", {
          count: lineCount,
          size: formatFileSize(fileSize),
          defaultValue_one: "{{count, number}} line · {{size}}",
          defaultValue_other: "{{count, number}} lines · {{size}}",
        })}
      >
        {controls}
        {!isPhone && <FindBar find={find} />}
        <BarButton
          icon="text-wrap"
          label={t("viewer.nonPdf.wrapLines", "Wrap lines")}
          active={wrap}
          onClick={() => setWrap((on) => !on)}
        />
        <BarButton
          icon="list"
          label={t("viewer.nonPdf.lineNumbers", "Line numbers")}
          active={showLineNumbers}
          onClick={() => setShowLineNumbers((on) => !on)}
        />
        <CopyTextButton text={text} />
      </ViewerToolbar>
      {isPhone && <FindBar find={find} />}
      {notice}
      {text === "" ? (
        <ViewerMessage title={t("viewer.nonPdf.emptyFile", "Empty file")} />
      ) : (
        <div
          ref={scrollRef}
          className="nonpdf-code"
          data-wrap={wrap || undefined}
          data-testid="code-view"
          tabIndex={0}
          role="region"
          aria-label={t("viewer.nonPdf.fileContents", "File contents")}
        >
          <div
            className="nonpdf-code__sizer"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index];
              const matches = (matchesByRow.get(item.index) ?? []).map(
                (match) => ({ ...match, active: match === activeMatch }),
              );
              return (
                <div
                  key={item.key}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  className="nonpdf-code__row"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  {showLineNumbers && (
                    <span
                      className="nonpdf-code__number"
                      style={{ width: `${String(lineCount).length}ch` }}
                    >
                      {row.lineNumber}
                    </span>
                  )}
                  <span className="nonpdf-code__text">
                    {renderLine(row.text, language, matches)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
