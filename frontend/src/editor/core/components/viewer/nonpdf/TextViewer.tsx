import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Box,
  Center,
  Checkbox,
  Group,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useVirtualizer, type ReactVirtualizer } from "@tanstack/react-virtual";

import { formatFileSize } from "@editor/utils/fileUtils";
import { renderMarkdown } from "@editor/components/viewer/nonpdf/MarkdownRenderer";
import { NonPdfSearchBar } from "@editor/components/viewer/nonpdf/NonPdfSearchBar";
import {
  foldForSearch,
  highlightMatches,
  revealElementInContainer,
} from "@editor/components/viewer/nonpdf/viewerSearch";

interface TextViewerProps {
  file: File;
  isMarkdown: boolean;
}

const LINE_HEIGHT_PX = 22;

export function TextViewer({ file, isMarkdown }: TextViewerProps) {
  const { t } = useTranslation();
  const [content, setContent] = useState<string | null>(null);
  const [showLineNumbers, setShowLineNumbers] = useState(!isMarkdown);
  const [renderMd, setRenderMd] = useState(isMarkdown);
  const [query, setQuery] = useState("");
  const [activeMatch, setActiveMatch] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [layoutVersion, setLayoutVersion] = useState(0);
  const parentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const setParentNode = useCallback((node: HTMLDivElement | null) => {
    parentRef.current = node;
    setScrollContainer(node);
  }, []);

  useEffect(() => {
    setContent(null);
    file.text().then(setContent);
  }, [file]);

  useEffect(() => {
    setShowLineNumbers(!isMarkdown);
    setRenderMd(isMarkdown);
    setQuery("");
    setActiveMatch(0);
    if (parentRef.current) parentRef.current.scrollTop = 0;
  }, [file, isMarkdown]);

  const lines = useMemo(() => content?.split("\n") ?? [], [content]);

  const renderedMarkdown = useMemo(
    () =>
      content !== null && isMarkdown && renderMd
        ? renderMarkdown(content)
        : null,
    [content, isMarkdown, renderMd],
  );

  const rowVirtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => LINE_HEIGHT_PX,
    overscan: 30,
  });

  useEffect(() => {
    if (!scrollContainer) return;
    const observer = new ResizeObserver(() => {
      setLayoutVersion((version) => version + 1);
    });
    observer.observe(scrollContainer);
    return () => observer.disconnect();
  }, [scrollContainer]);

  const deferredQuery = useDeferredValue(query);
  const matchLines = useMemo(() => {
    const needle = foldForSearch(deferredQuery.trim());
    if (!needle) return [];
    return lines.reduce<number[]>((matches, line, index) => {
      if (foldForSearch(line).includes(needle)) matches.push(index);
      return matches;
    }, []);
  }, [lines, deferredQuery]);
  const scrolledMatchRef = useRef("");
  const activeLineIndex = matchLines[activeMatch];

  useEffect(() => {
    setActiveMatch(0);
    scrolledMatchRef.current = "";
  }, [deferredQuery, file]);

  useEffect(() => {
    if (activeLineIndex === undefined) return;
    const key = `${deferredQuery}:${activeMatch}:${activeLineIndex}:${scrollRequest}`;
    if (scrolledMatchRef.current === key) return;
    scrolledMatchRef.current = key;
    rowVirtualizer.scrollToIndex(activeLineIndex, { align: "center" });
  }, [
    activeLineIndex,
    activeMatch,
    deferredQuery,
    rowVirtualizer,
    scrollRequest,
  ]);

  const virtualRows = rowVirtualizer.getVirtualItems();
  const revealTriggerKey = `${deferredQuery}:${activeMatch}:${activeLineIndex ?? ""}:${scrollRequest}:${layoutVersion}`;
  const lastRevealTriggerRef = useRef("");
  const pendingRevealRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastRevealTriggerRef.current === revealTriggerKey) return;
    lastRevealTriggerRef.current = revealTriggerKey;
    pendingRevealRef.current = revealTriggerKey;
  }, [revealTriggerKey]);

  useEffect(() => {
    if (!pendingRevealRef.current || activeLineIndex === undefined) return;
    const container = parentRef.current;
    if (!container) return;
    const frame = requestAnimationFrame(() => {
      if (!pendingRevealRef.current) return;
      const currentContainer = parentRef.current;
      if (!currentContainer) return;
      const mark = currentContainer.querySelector<HTMLElement>(
        `[data-index="${activeLineIndex}"] mark`,
      );
      if (!mark) return;
      revealElementInContainer(currentContainer, mark, { vertical: true });
      pendingRevealRef.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [activeLineIndex, revealTriggerKey, virtualRows]);

  useEffect(() => {
    if (renderedMarkdown !== null) return;
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        const input = searchInputRef.current;
        if (!input) return;
        event.preventDefault();
        input.focus();
        input.select();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [renderedMarkdown]);

  const stepMatch = (delta: number) => {
    if (matchLines.length === 0) return;
    setActiveMatch(
      (current) => (current + delta + matchLines.length) % matchLines.length,
    );
    setScrollRequest((request) => request + 1);
  };

  if (content === "") {
    return (
      <Center style={{ flex: 1 }}>
        <Text c="dimmed" size="sm">
          {t("viewer.nonPdf.emptyFile")}
        </Text>
      </Center>
    );
  }

  return (
    <Stack gap={0} style={{ height: "100%", flex: 1, minHeight: 0 }}>
      {/* Toolbar */}
      <Paper
        radius={0}
        px="sm"
        style={{
          borderBottom: "1px solid var(--c-border)",
          backgroundColor: "var(--c-surface)",
          flexShrink: 0,
          minHeight: 44,
          display: "flex",
          alignItems: "center",
        }}
      >
        <Group gap="md" align="center">
          <Text size="xs" c="dimmed">
            {t("viewer.nonPdf.textStats", {
              lines: lines.length.toLocaleString(),
              size: formatFileSize(file.size),
            })}
          </Text>
          {!isMarkdown && (
            <Checkbox
              label={<Text size="xs">{t("viewer.nonPdf.lineNumbers")}</Text>}
              checked={showLineNumbers}
              onChange={(e) => setShowLineNumbers(e.currentTarget.checked)}
              size="xs"
            />
          )}
          {isMarkdown && (
            <Checkbox
              label={<Text size="xs">{t("viewer.nonPdf.renderMarkdown")}</Text>}
              checked={renderMd}
              onChange={(e) => setRenderMd(e.currentTarget.checked)}
              size="xs"
            />
          )}
          {renderedMarkdown === null && (
            <NonPdfSearchBar
              query={query}
              onQueryChange={setQuery}
              totalMatches={matchLines.length}
              activeMatch={activeMatch}
              onNext={() => stepMatch(1)}
              onPrevious={() => stepMatch(-1)}
              inputRef={searchInputRef}
            />
          )}
        </Group>
      </Paper>

      {/* Content */}
      <div
        ref={setParentNode}
        style={{
          flex: 1,
          overflow: "auto",
          position: "relative",
          backgroundColor: "var(--c-bg)",
          padding: renderedMarkdown !== null ? "1rem" : 0,
        }}
      >
        <TextViewerContent
          content={content}
          renderedMarkdown={renderedMarkdown}
          lines={lines}
          showLineNumbers={showLineNumbers}
          rowVirtualizer={rowVirtualizer}
          deferredQuery={deferredQuery}
        />
      </div>
    </Stack>
  );
}

function TextViewerContent({
  content,
  renderedMarkdown,
  lines,
  showLineNumbers,
  rowVirtualizer,
  deferredQuery,
}: {
  content: string | null;
  renderedMarkdown: React.ReactNode[] | null;
  lines: string[];
  showLineNumbers: boolean;
  rowVirtualizer: ReactVirtualizer<HTMLDivElement, Element>;
  deferredQuery: string;
}) {
  const { t } = useTranslation();
  if (content === null) {
    return (
      <Center style={{ height: "100%" }}>
        <Text c="dimmed" size="sm">
          {t("viewer.nonPdf.loading")}
        </Text>
      </Center>
    );
  }
  if (renderedMarkdown !== null) {
    return (
      <Box
        style={{
          maxWidth: 800,
          margin: "0 auto",
          padding: "20px 28px",
          background: "#ffffff",
          // The rendered page is a white sheet in either scheme, so its
          // copy takes a fixed dark ink rather than inheriting the theme's,
          // which would be near-white here.
          color: "var(--c-text-on-light)",
          borderRadius: 6,
        }}
      >
        {renderedMarkdown}
      </Box>
    );
  }
  return (
    <div
      style={{
        height: `${rowVirtualizer.getTotalSize()}px`,
        width: "100%",
        position: "relative",
        fontFamily: "monospace",
        fontSize: "0.8rem",
        lineHeight: `${LINE_HEIGHT_PX}px`,
      }}
    >
      {rowVirtualizer.getVirtualItems().map((virtualRow) => {
        const line = lines[virtualRow.index];
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={rowVirtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualRow.start}px)`,
              display: "flex",
              alignItems: "flex-start",
              minHeight: `${LINE_HEIGHT_PX}px`,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {showLineNumbers && (
              <span
                style={{
                  paddingRight: 16,
                  paddingLeft: 8,
                  textAlign: "right",
                  color: "var(--c-text-muted)",
                  userSelect: "none",
                  borderRight: "1px solid var(--c-border)",
                  minWidth: `${String(lines.length).length + 2}ch`,
                  flexShrink: 0,
                }}
              >
                {virtualRow.index + 1}
              </span>
            )}
            <span
              style={{
                paddingLeft: showLineNumbers ? 12 : 8,
                flex: 1,
                color: "var(--c-text)",
              }}
            >
              {line ? highlightMatches(line, deferredQuery) : " "}
            </span>
          </div>
        );
      })}
    </div>
  );
}
