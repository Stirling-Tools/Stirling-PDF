import { useCallback, useRef, useState, type ReactNode } from "react";
import type JSZip from "jszip";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { getFileTypeIcon } from "@editor/components/shared/filePreview/getFileTypeIcon";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { WorkbenchBarSlot } from "@editor/components/viewer/nonpdf/WorkbenchBarSlot";
import { inlineHtmlAssets } from "@editor/components/viewer/nonpdf/inlineHtmlAssets";
import { imageMimeType } from "@editor/components/viewer/nonpdf/imagePages";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import {
  ConvertToPdfContext,
  ViewerToolbar,
} from "@editor/components/viewer/nonpdf/ViewerToolbar";
import {
  MAX_ENTRY_BYTES,
  readEntry,
  readZip,
  type ZipEntry,
} from "@editor/components/viewer/nonpdf/zipEntries";
import {
  detectNonPdfFileType,
  formatFileSize,
  isPdfFile,
} from "@editor/utils/fileUtils";

const ROW_HEIGHT = 36;

const canOpen = ({ path, size }: ZipEntry) =>
  size <= MAX_ENTRY_BYTES &&
  (isPdfFile({ name: path }) ||
    detectNonPdfFileType({ name: path }) !== "unknown");

interface ArchiveViewerProps {
  file: File;
  /** Draws an opened entry; passed in because the entry can be any format. */
  renderEntry: (entry: File) => ReactNode;
}

export function ArchiveViewer({ file, renderEntry }: ArchiveViewerProps) {
  const { t } = useTranslation();
  const content = useFileContent(file, readZip);
  const [opened, setOpened] = useState<ZipEntry | null>(null);

  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  const { zip, entries } = content.data;

  if (opened) {
    return (
      <div className="nonpdf-view">
        <WorkbenchBarSlot id="nonpdf-archive" section="row-start" order={0}>
          <span className={`nonpdf-bar-crumb ${privateContentClassName}`}>
            <BarButton
              icon="arrow-left"
              label={file.name}
              onClick={() => setOpened(null)}
            />
            <span className="nonpdf-bar-info" title={opened.path}>
              {opened.path}
            </span>
          </span>
        </WorkbenchBarSlot>
        {/* The Convert tool would act on the archive, not on this entry. */}
        <ConvertToPdfContext.Provider value={null}>
          <OpenedEntry
            archive={file}
            zip={zip}
            entry={opened}
            renderEntry={renderEntry}
          />
        </ConvertToPdfContext.Provider>
      </div>
    );
  }

  return (
    <div className="nonpdf-view">
      <ViewerToolbar
        info={t("viewer.nonPdf.archiveStats", {
          count: entries.length,
          size: formatFileSize(file.size),
          defaultValue_one: "{{count}} file · {{size}}",
          defaultValue_other: "{{count}} files · {{size}}",
        })}
      />
      {entries.length === 0 ? (
        <ViewerMessage
          icon="archive"
          title={t("viewer.nonPdf.archiveEmpty", "This archive is empty")}
        />
      ) : (
        <EntryList entries={entries} onOpen={setOpened} />
      )}
    </div>
  );
}

function EntryList({
  entries,
  onOpen,
}: {
  entries: ZipEntry[];
  onOpen: (entry: ZipEntry) => void;
}) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  return (
    <div
      ref={scrollRef}
      className="nonpdf-archive"
      tabIndex={0}
      role="region"
      aria-label={t("viewer.nonPdf.archiveContents", "Archive contents")}
    >
      <div style={{ position: "relative", height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const entry = entries[item.index];
          const nameStart = entry.path.lastIndexOf("/") + 1;
          const style = { transform: `translateY(${item.start}px)` };
          const row = (
            <>
              {getFileTypeIcon(new File([], entry.path), "1.25rem")}
              <span className="nonpdf-archive__path" title={entry.path}>
                <span className="nonpdf-archive__dir">
                  {entry.path.slice(0, nameStart)}
                </span>
                {entry.path.slice(nameStart)}
              </span>
              <span className="nonpdf-archive__size">
                {formatFileSize(entry.size)}
              </span>
            </>
          );
          return canOpen(entry) ? (
            <button
              key={entry.path}
              type="button"
              className="nonpdf-archive__entry"
              style={style}
              onClick={() => onOpen(entry)}
            >
              {row}
            </button>
          ) : (
            <div
              key={entry.path}
              className="nonpdf-archive__entry"
              style={style}
            >
              {row}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OpenedEntry({
  archive,
  zip,
  entry,
  renderEntry,
}: {
  archive: File;
  zip: JSZip;
  entry: ZipEntry;
  renderEntry: (entry: File) => ReactNode;
}) {
  const extract = useCallback(async () => {
    if (detectNonPdfFileType({ name: entry.path }) !== "html") {
      return readEntry(entry, imageMimeType(entry.path));
    }
    const html = await inlineHtmlAssets(zip, entry.path);
    const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
    return new File([html], name, { type: "text/html" });
  }, [zip, entry]);
  const content = useFileContent(archive, extract);

  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  return renderEntry(content.data);
}
