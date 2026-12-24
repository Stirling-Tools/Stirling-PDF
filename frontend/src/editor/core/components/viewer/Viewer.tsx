import { useEffect, useMemo, useRef } from "react";
import EmbedPdfViewer from "@editor/components/viewer/EmbedPdfViewer";
import type { EmbedPdfViewerProps } from "@editor/components/viewer/EmbedPdfViewer";
import {
  NonPdfViewerWrapper,
  type ViewerProps,
} from "@editor/components/viewer/NonPdfViewer";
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

type ViewerComponentProps = ViewerProps &
  SignatureOverlayPassThrough & {
    /** Signing coordinates belong to the source document's pages; never swap them for a preview. */
    preserveSourcePages?: boolean;
  };

const Viewer = (props: ViewerComponentProps) => {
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
  const {
    session,
    activeMemberName,
    autoOpen,
    renderedFile,
    renderedPermissions,
    renderedMembersEncrypted,
    preparing,
  } = usePortfolioSession(
    activeFile instanceof File ? activeFile : null,
    !props.preserveSourcePages,
  );

  const hadSession = useRef(false);
  useEffect(() => {
    if (
      session &&
      autoOpen &&
      !isAttachmentSidebarVisible &&
      !activeMemberName
    ) {
      toggleAttachmentSidebar();
    }
    // Don't carry the portfolio panel over to the next file.
    if (!session && hadSession.current && isAttachmentSidebarVisible) {
      toggleAttachmentSidebar();
    }
    hadSession.current = session !== null;
    // Keyed on the portfolio alone: opening a member must not reopen a panel the
    // reader has closed, and switching portfolios should offer it again.
  }, [session?.file, autoOpen]);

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

  const viewer =
    activeFile && !isPdfFile(activeFile) ? (
      <NonPdfViewerWrapper {...props} />
    ) : (
      <EmbedPdfViewer
        {...props}
        renderedFile={renderedFile}
        renderedFilePending={preparing}
        renderedPermissions={renderedPermissions}
        renderedMembersEncrypted={renderedMembersEncrypted}
        portfolioPinned={portfolio !== null}
      />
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
      {viewer}
      <AttachmentSidebar
        visible={isAttachmentSidebarVisible}
        portfolio={portfolio}
      />
    </div>
  );
};

export default Viewer;
