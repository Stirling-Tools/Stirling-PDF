import { useEffect, useMemo, useRef } from "react";
import EmbedPdfViewer from "@editor/components/viewer/EmbedPdfViewer";
import type { EmbedPdfViewerProps } from "@editor/components/viewer/EmbedPdfViewer";
import {
  NonPdfViewer,
  type ViewerProps,
} from "@editor/components/viewer/NonPdfViewer";
import { SIDEBAR_WIDTH } from "@editor/components/viewer/SidebarBase";
import { AttachmentSidebar } from "@editor/components/viewer/AttachmentSidebar";
import { usePortfolioSession } from "@editor/components/viewer/hooks/usePortfolioSession";
import { useAllFiles } from "@editor/contexts/FileContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { isStirlingFile } from "@editor/types/fileContext";
import { isPdfFile } from "@editor/utils/fileUtils";

export type { ViewerProps };

// Signature-overlay props live on EmbedPdfViewerProps; Viewer passes them through
// so callers can drive the overlay. They don't apply to the non-PDF viewer.
type SignatureOverlayPassThrough = Pick<
  EmbedPdfViewerProps,
  | "signaturePreviews"
  | "readOnlySignaturePreviews"
  | "signaturePreviewsReadOnly"
  | "signaturePlacementMode"
  | "signaturePlacementData"
  | "signaturePlacementType"
  | "onSignaturePreviewsChange"
  | "signatureOverlayApiRef"
>;

const Viewer = (props: ViewerProps & SignatureOverlayPassThrough) => {
  const { files: activeFiles } = useAllFiles();
  const {
    activeFileId,
    isAttachmentSidebarVisible,
    toggleAttachmentSidebar,
    closeAttachmentSidebar,
  } = useViewer();

  // Determine the active file — previewFile takes priority, then look up by stable ID
  const activeFile = useMemo(() => {
    if (props.previewFile) return props.previewFile;
    const byId = activeFileId
      ? activeFiles.find((f) => isStirlingFile(f) && f.fileId === activeFileId)
      : null;
    return byId ?? activeFiles[0] ?? null;
  }, [props.previewFile, activeFiles, activeFileId]);

  // A portfolio stays pinned while its members are read, so the panel below
  // outlives the viewer swap that opening a non-PDF member causes.
  const { session, activeMemberName } = usePortfolioSession(
    activeFile instanceof File ? activeFile : null,
  );

  const hadSession = useRef(false);
  useEffect(() => {
    if (session && !isAttachmentSidebarVisible && !activeMemberName) {
      toggleAttachmentSidebar();
    }
    // Don't carry the portfolio panel over to the next file.
    if (!session && hadSession.current && isAttachmentSidebarVisible) {
      toggleAttachmentSidebar();
    }
    hadSession.current = session !== null;
    // Keyed on the portfolio alone: opening a member must not reopen a panel the
    // reader has closed, and switching portfolios should offer it again.
  }, [session?.file]);

  // Closing the preview unmounts Viewer mid-portfolio, before the effect above sees it end.
  const sessionActive = useRef(false);
  useEffect(() => {
    sessionActive.current = session !== null;
  });
  useEffect(
    () => () => {
      if (sessionActive.current) closeAttachmentSidebar();
    },
    [closeAttachmentSidebar],
  );

  const portfolio = useMemo(
    () => (session ? { ...session, activeMemberName } : null),
    [session, activeMemberName],
  );

  const showsPdf = !activeFile || isPdfFile(activeFile);
  const viewer =
    activeFile && !showsPdf ? (
      // Keyed so page, zoom and sort from one file do not carry to the next.
      <NonPdfViewer
        key={
          isStirlingFile(activeFile)
            ? activeFile.fileId
            : `${activeFile.name}|${activeFile.size}|${activeFile.lastModified}`
        }
        file={activeFile}
      />
    ) : (
      <EmbedPdfViewer {...props} portfolioPinned={portfolio !== null} />
    );

  if (!portfolio) return viewer;

  // The panel is fixed-positioned against its nearest contained ancestor, which
  // inside the PDF viewer is that viewer's own root. Above both viewers it needs
  // an equivalent, or it anchors to the window and covers the tool rail.
  return (
    <div
      style={{
        position: "relative",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        contain: "content",
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          // The PDF viewer leaves room for the panel itself.
          marginRight:
            isAttachmentSidebarVisible && !showsPdf ? SIDEBAR_WIDTH : 0,
        }}
      >
        {viewer}
      </div>
      <AttachmentSidebar
        visible={isAttachmentSidebarVisible}
        portfolio={portfolio}
      />
    </div>
  );
};

export default Viewer;
