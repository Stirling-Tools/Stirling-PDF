import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { createPluginRegistration, type PluginRegistry } from "@embedpdf/core";
import type { InitialDocumentOptions } from "@embedpdf/plugin-document-manager";
import { EmbedPDF, useDocumentState } from "@embedpdf/core/react";
import { useLocalPdfiumEngine } from "@editor/hooks/useLocalPdfiumEngine";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import { Banner } from "@editor/ui/Banner";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import {
  bindPdfViewerSource,
  withPdfViewerAccess,
} from "@editor/components/viewer/pdfViewerAccess";
import { useSignaturePreviewHistory } from "@editor/hooks/signing/useSignaturePreviewHistory";

// Import the essential plugins
import {
  Viewport,
  ViewportPluginPackage,
  useViewportElement,
} from "@embedpdf/plugin-viewport/react";
import { Scroller, ScrollPluginPackage } from "@embedpdf/plugin-scroll/react";
import { DocumentManagerPluginPackage } from "@embedpdf/plugin-document-manager/react";
import {
  RenderLayer,
  RenderPluginPackage,
} from "@embedpdf/plugin-render/react";
import { ZoomPluginPackage, ZoomMode } from "@embedpdf/plugin-zoom/react";
import { InteractionManagerPluginPackage } from "@embedpdf/plugin-interaction-manager/react";
import {
  SelectionLayer,
  SelectionPluginPackage,
} from "@embedpdf/plugin-selection/react";
import {
  TilingLayer,
  TilingPluginPackage,
} from "@embedpdf/plugin-tiling/react";
import { PanPluginPackage } from "@embedpdf/plugin-pan/react";
import { VIEWER_PAN_CONFIG } from "@editor/components/viewer/viewerPanConfig";
import {
  ViewerGlobalPointerProvider,
  ViewerPagePointerProvider,
} from "@editor/components/viewer/ViewerPointerProviders";
import { PDF_RENDER_FILTERS } from "@editor/components/viewer/pdfRenderFilters";
import { SpreadPluginPackage, SpreadMode } from "@embedpdf/plugin-spread/react";
import { SearchPluginPackage } from "@embedpdf/plugin-search/react";
import { ThumbnailPluginPackage } from "@embedpdf/plugin-thumbnail/react";
import { RotatePluginPackage, Rotate } from "@embedpdf/plugin-rotate/react";
import { ExportPluginPackage } from "@embedpdf/plugin-export/react";
import { BookmarkPluginPackage } from "@embedpdf/plugin-bookmark/react";
import { AttachmentPluginPackage } from "@embedpdf/plugin-attachment/react";
import { PrintPluginPackage } from "@embedpdf/plugin-print/react";
import { HistoryPluginPackage } from "@embedpdf/plugin-history/react";
import {
  AnnotationLayer,
  AnnotationPluginPackage,
  useAnnotationCapability,
} from "@embedpdf/plugin-annotation/react";
import { LockModeType } from "@embedpdf/plugin-annotation";
import type { AnnotationEvent } from "@embedpdf/plugin-annotation";
import type { BoxedAnnotationRenderer } from "@embedpdf/plugin-annotation/react";
import {
  PdfAnnotationBorderStyle,
  PdfAnnotationSubtype,
} from "@embedpdf/models";
import type { PdfAnnotationObject, Rect } from "@embedpdf/models";
import { registerAnnotationTools } from "@editor/components/viewer/annotationTools";
import {
  RedactionPluginPackage,
  RedactionLayer,
} from "@embedpdf/plugin-redaction/react";
import { CustomSearchLayer } from "@editor/components/viewer/CustomSearchLayer";
import { useActiveUrlSource } from "@editor/components/viewer/useActiveUrlSource";
import { ZoomAPIBridge } from "@editor/components/viewer/ZoomAPIBridge";
import { VIEWER_VIEWPORT_ATTR } from "@editor/components/viewer/usePagesPastInset";
import { Center, Loader, Stack, Text } from "@mantine/core";
import { ScrollAPIBridge } from "@editor/components/viewer/ScrollAPIBridge";
import { RenderFormsBridge } from "@editor/components/viewer/RenderFormsBridge";
import { SelectionAPIBridge } from "@editor/components/viewer/SelectionAPIBridge";
import { PanAPIBridge } from "@editor/components/viewer/PanAPIBridge";
import { SpreadAPIBridge } from "@editor/components/viewer/SpreadAPIBridge";
import { SearchAPIBridge } from "@editor/components/viewer/SearchAPIBridge";
import { ThumbnailAPIBridge } from "@editor/components/viewer/ThumbnailAPIBridge";
import { RotateAPIBridge } from "@editor/components/viewer/RotateAPIBridge";
import { SignatureAPIBridge } from "@editor/components/viewer/SignatureAPIBridge";
import { AnnotationAPIBridge } from "@editor/components/viewer/AnnotationAPIBridge";
import { HistoryAPIBridge } from "@editor/components/viewer/HistoryAPIBridge";
import type {
  SignatureAPI,
  AnnotationAPI,
  AnnotationMenuAnchor,
  HistoryAPI,
  SignaturePreview,
  SignatureOverlayAPI,
} from "@editor/components/viewer/viewerTypes";
import {
  SignaturePreviewLayer,
  type SignaturePreviewLayerProps,
} from "@editor/components/viewer/SignaturePreviewLayer";
import { ExportAPIBridge } from "@editor/components/viewer/ExportAPIBridge";
import { BookmarkAPIBridge } from "@editor/components/viewer/BookmarkAPIBridge";
import { AttachmentAPIBridge } from "@editor/components/viewer/AttachmentAPIBridge";
import { PrintAPIBridge } from "@editor/components/viewer/PrintAPIBridge";
import { isPdfFile } from "@editor/utils/fileUtils";
import { useTranslation } from "react-i18next";
import { LinkLayer } from "@editor/components/viewer/LinkLayer";
import { TextSelectionHandler } from "@editor/components/viewer/TextSelectionHandler";
import { RedactionSelectionMenu } from "@editor/components/viewer/RedactionSelectionMenu";
import { AnnotationSelectionMenu } from "@editor/components/viewer/AnnotationSelectionMenu";
import { AnnotationMenuEvents } from "@editor/components/viewer/AnnotationMenuEvents";
import { DocumentSwapBridge } from "@editor/components/viewer/DocumentSwapBridge";
import { PdfPasswordBridge } from "@editor/components/viewer/PdfPasswordBridge";
import { isStirlingFile } from "@editor/types/fileContext";
import type { FileId } from "@editor/types/file";
import {
  pdfAllows,
  canPrintPdf,
  pdfEditingLocked,
} from "@editor/services/pdfPermissions";
import {
  signedPdfEditsBlocked,
  type PdfAccess,
} from "@editor/services/pdfAccessService";

import { PdfPermissionFlag } from "@embedpdf/models";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";

import {
  DocumentRestoreBridge,
  type DocumentRestoreEvent,
  type DocumentRestoreRequest,
} from "@editor/components/viewer/DocumentRestoreBridge";
import { AnnotationDeletedMenu } from "@editor/components/viewer/AnnotationDeletedMenu";
import { TextSelectionMenu } from "@editor/components/viewer/TextSelectionMenu";
import {
  RedactionPendingTracker,
  RedactionPendingTrackerAPI,
} from "@editor/components/viewer/RedactionPendingTracker";
import { RedactionAPIBridge } from "@editor/components/viewer/RedactionAPIBridge";
import { DocumentPermissionsAPIBridge } from "@editor/components/viewer/DocumentPermissionsAPIBridge";
import { DocumentReadyWrapper } from "@editor/components/viewer/DocumentReadyWrapper";
import { InitialDocumentLoadBridge } from "@editor/components/viewer/InitialDocumentLoadBridge";
import ToolLoadingFallback from "@editor/components/tools/ToolLoadingFallback";
import { useFontFallbackConfig } from "@editor/hooks/useFontFallbackConfig";
import { pdfiumWasmUrl } from "@editor/services/wasmPrecompiler";
import { FormFieldOverlay } from "@editor/tools/formFill/FormFieldOverlay";
import { FormCreationInteractionLock } from "@editor/tools/formFill/FormCreationInteractionLock";
import { ViewerInteractionLock } from "@editor/components/viewer/ViewerInteractionLock";
import type { ViewerPageLayerProps } from "@editor/contexts/viewer/ViewerPageTool";
import { FormFieldCreationOverlay } from "@editor/tools/formFill/FormFieldCreationOverlay";
import { FormFieldEditOverlay } from "@editor/tools/formFill/FormFieldEditOverlay";
import { ButtonAppearanceOverlay } from "@editor/tools/formFill/ButtonAppearanceOverlay";
import SignatureFieldOverlay from "@editor/components/viewer/SignatureFieldOverlay";
import { StampGuideLayer } from "@editor/components/viewer/StampGuideLayer";
import { CommentsSidebar } from "@editor/components/viewer/CommentsSidebar";
import { CommentAuthorProvider } from "@editor/contexts/CommentAuthorContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { accountService } from "@editor/services/accountService";

interface LocalEmbedPDFProps {
  file?: File | Blob;
  url?: string | null;
  exportOriginal?: File;
  exportProtect?: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
  fileName?: string;
  enableAnnotations?: boolean;
  enableRedaction?: boolean;
  enableFormFill?: boolean;
  /** True while the PDF access check is running, so form rendering is not yet decided. */
  pdfAccessPending?: boolean;
  /** Structural create/modify overlays only mount while the Form tool owns the viewer. */
  formEditingActive?: boolean;
  /** A tool's layer that replaces each page's own, or null for the viewer's layers. */
  pageLayer?: ComponentType<ViewerPageLayerProps> | null;
  isManualRedactionMode?: boolean;
  showBakedAnnotations?: boolean;
  onSignatureAdded?: (annotation: PdfAnnotationObject) => void;
  signatureApiRef?: React.RefObject<SignatureAPI | null>;
  annotationApiRef?: React.RefObject<AnnotationAPI | null>;
  historyApiRef?: React.RefObject<HistoryAPI | null>;
  redactionTrackerRef?: React.RefObject<RedactionPendingTrackerAPI>;
  /** File identity passed through to FormFieldOverlay for stale-field guards */
  fileId?: string | null;
  /** Comments sidebar visibility and offset (from EmbedPdfViewer) */
  isCommentsSidebarVisible?: boolean;
  commentsSidebarRightOffset?: string;
  /** When true, blocks the general ink/pen annotation tool (sign tool context). */
  isSignMode?: boolean;
  /** Controls CSS filter applied only to rendered PDF canvas tiles */
  pdfRenderMode?: "normal" | "dark" | "sepia";
  // ── Signature overlay (opt-in; all default off) ──────────────────────────
  /** Read-only / interactive signature preview overlays to render per page. */
  signaturePreviews?: SignaturePreview[];
  /** Submitted marks rendered separately from editable previews and excluded from submission. */
  readOnlySignaturePreviews?: SignaturePreview[];
  /** If true, previews are display-only (cannot be moved, resized, or deleted). */
  signaturePreviewsReadOnly?: boolean;
  /** When true (and not read-only), clicking a page places a new preview. */
  signaturePlacementMode?: boolean;
  /** Base64 PNG used for placement and the cursor ghost preview. */
  signaturePlacementData?: string;
  /** Signature type assigned to newly placed previews. */
  signaturePlacementType?: "canvas" | "image" | "text";
  /** Emits the full updated preview array whenever overlays change. */
  onSignaturePreviewsChange?: (previews: SignaturePreview[]) => void;
  /** Imperative handle for reading/clearing/deleting signature previews. */
  signatureOverlayApiRef?: React.RefObject<SignatureOverlayAPI | null>;
  /** Veto for a swap the mounted document already shows; must be stable. */
  shouldSkipBytes?: (stableKey: string) => boolean;
  /** Fires from the layout pass that mounts a page, before it paints. */
  onPageLayout?: () => void;
  /** Reports the width the pages' scrollbar takes, 0 while there is none. */
  onScrollbarWidthChange?: (width: number) => void;
  /** Fires when the swap bridge activates a replacement document. */
  onDocumentSwapped?: (documentId: string) => void;
  /** Fires when the swap bridge fails to open or activate a replacement document. */
  onDocumentSwapFailed?: (error: unknown) => void;
  /** Includes initial loads after a remount; keyed to the requested file's bytes. */
  onDocumentReady?: (fileKey: string) => void;
  /** Includes byte-read failures, engine errors and cancelled loads. */
  onDocumentLoadFailed?: (fileKey: string, error: unknown) => void;
  onPasswordRequired?: () => void;
  /** Offered on the error screen when PDFium cannot parse the open file. */
  onRepair?: (fileId: FileId) => void;
  repairingFileId?: FileId | null;
  /** True while a view restore is in flight; gates the per-page layout hook. */
  restorePending?: boolean;
  restoreRequest?: DocumentRestoreRequest | null;
  onRestoreEvent?: (event: DocumentRestoreEvent) => void;
}

interface ViewerPageContainerProps {
  documentId: string;
  pageIndex: number;
  width: number;
  height: number;
  children: React.ReactNode;
  /** Runs in the same layout pass that mounts a page, before it paints. */
  onPageLayout?: () => void;
  /** Gates the layout callback so steady-state scrolling pays nothing. */
  restorePending?: boolean;
  /**
   * Clip overlays to the page rect. A page tool's handles must stay reachable
   * where an object sticks out past the page edge.
   */
  clip?: boolean;
}

function normalizePageRotation(rotation: number | null | undefined): number {
  const value =
    typeof rotation === "number" && Number.isFinite(rotation) ? rotation : 0;
  return ((Math.round(value) % 4) + 4) % 4;
}

// LinkLayer owns link hit-testing, so this draws the underline or border and
// nothing else: adding the built-in renderer's transparent rect back would
// double every link's clickable overlay.
function LinkStyling({
  rect,
  scale,
  strokeColor = "#0000FF",
  strokeWidth = 2,
  strokeStyle = PdfAnnotationBorderStyle.UNDERLINE,
  strokeDashArray,
}: {
  rect: Rect;
  scale: number;
  strokeColor?: string;
  strokeWidth?: number;
  strokeStyle?: PdfAnnotationBorderStyle;
  strokeDashArray?: number[];
}) {
  const { width, height } = rect.size;
  const svgWidth = width * scale;
  const svgHeight = height * scale;
  const dashArray =
    strokeStyle === PdfAnnotationBorderStyle.DASHED
      ? (strokeDashArray?.join(",") ?? `${strokeWidth * 3},${strokeWidth}`)
      : undefined;
  const isUnderline = strokeStyle === PdfAnnotationBorderStyle.UNDERLINE;
  return (
    // icon-lint-allow: runtime-generated-svg -- each link's box is measured from the annotation rect
    <svg
      style={{
        position: "absolute",
        width: svgWidth,
        height: svgHeight,
        pointerEvents: "none",
        zIndex: 2,
      }}
      width={svgWidth}
      height={svgHeight}
      viewBox={`0 0 ${width} ${height}`}
    >
      {isUnderline ? (
        <line
          x1={1}
          y1={height - 1}
          x2={width - 1}
          y2={height - 1}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={dashArray}
          style={{ pointerEvents: "none" }}
        />
      ) : (
        <rect
          x={strokeWidth / 2}
          y={strokeWidth / 2}
          width={Math.max(width - strokeWidth, 0)}
          height={Math.max(height - strokeWidth, 0)}
          fill="transparent"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeDasharray={dashArray}
          style={{ pointerEvents: "none" }}
        />
      )}
    </svg>
  );
}

// Replaces the built-in link renderer, so every field it drops is a decision:
// no selectOverride, because the default selects a threaded reply link itself
// rather than its parent, and no renderLocked, because a locked link needs no
// hit target of its own.
const LINK_RENDERERS: BoxedAnnotationRenderer[] = [
  {
    id: "link",
    matches: (annotation) => annotation.type === PdfAnnotationSubtype.LINK,
    matchesPreview: (preview) => preview.type === PdfAnnotationSubtype.LINK,
    render: ({ currentObject, scale }) => {
      if (currentObject.type !== PdfAnnotationSubtype.LINK) return <></>;
      const { rect, strokeColor, strokeWidth, strokeStyle, strokeDashArray } =
        currentObject;
      return (
        <LinkStyling
          rect={rect}
          scale={scale}
          strokeColor={strokeColor}
          strokeWidth={strokeWidth}
          strokeStyle={strokeStyle}
          strokeDashArray={strokeDashArray}
        />
      );
    },
    renderPreview: ({ data, bounds, scale }) => {
      // BoxedAnnotationRenderer erases the preview data type, so `data` arrives
      // as unknown.
      const { strokeWidth, strokeColor } = data as {
        strokeWidth: number;
        strokeColor: string;
      };
      return (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: bounds.size.width * scale,
            height: bounds.size.height * scale,
            borderBottom: `${strokeWidth * scale}px solid ${strokeColor}`,
            backgroundColor: "rgba(0, 0, 255, 0.05)",
            boxSizing: "border-box",
          }}
        />
      );
    },
    interactionDefaults: {
      isDraggable: true,
      isResizable: true,
      isRotatable: false,
    },
    useAppearanceStream: false,
    hideSelectionMenu: (annotation) => !!annotation.inReplyToId,
  },
];

function ViewerPageContainer({
  documentId,
  pageIndex,
  width,
  height,
  children,
  onPageLayout,
  restorePending = false,
  clip = true,
}: ViewerPageContainerProps) {
  const documentState = useDocumentState(documentId);
  const pageRotation = normalizePageRotation(
    documentState?.document?.pages?.[pageIndex]?.rotation,
  );

  useLayoutEffect(() => {
    if (!restorePending) return;
    onPageLayout?.();
  });

  return (
    <div
      data-page-index={pageIndex}
      data-page-width={width}
      data-page-height={height}
      data-page-rotation={pageRotation}
      style={{
        width,
        height,
        position: "relative",
        overflow: clip ? "hidden" : "visible",
        userSelect: "none",
        WebkitUserSelect: "none",
        MozUserSelect: "none",
        msUserSelect: "none",
        boxShadow: "0 2px 8px rgba(0, 0, 0, 0.15)",
      }}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
      onDragOver={(e) => e.preventDefault()}
    >
      {children}
    </div>
  );
}

type SignatureOverlayOptions = Omit<
  SignaturePreviewLayerProps,
  "pageIndex" | "pageWidth" | "pageHeight"
>;

type PdfRenderMode = NonNullable<LocalEmbedPDFProps["pdfRenderMode"]>;

const PAGE_PREVIEW_MAX_EDGE = 1024;

interface PageLayerProps {
  documentId: string;
  pageIndex: number;
}

interface PageGeometry extends PageLayerProps {
  width: number;
  height: number;
}

interface PageLayerOptions {
  file?: File | Blob;
  fileId?: string | null;
  pdfRenderMode: PdfRenderMode;
  enableFormFill: boolean;
  /** The page bitmap already includes form widgets, signatures among them. */
  formsInBitmap: boolean;
  formEditingActive: boolean;
  pageLayer: ComponentType<ViewerPageLayerProps> | null;
  enableAnnotations: boolean;
  annotationsReadOnly: boolean;
  canCopy: boolean;
  enableRedaction: boolean;
  showBakedAnnotations: boolean;
  onAnnotationMenuAnchor: (anchor: AnnotationMenuAnchor | null) => void;
  /** Null while the signature preview overlay is not mounted. */
  signatureOverlay: SignatureOverlayOptions | null;
  readOnlySignaturePreviews?: SignaturePreview[];
}

/** Everything a page needs besides the geometry the Scroller supplies. */
interface ViewerPageOptions extends PageLayerOptions {
  onPageLayout?: () => void;
  restorePending: boolean;
}

function PageTiles({
  documentId,
  pageIndex,
  renderMode,
  hidden = false,
}: PageLayerProps & { renderMode: PdfRenderMode; hidden?: boolean }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transition: "filter 0.25s ease",
        filter: PDF_RENDER_FILTERS[renderMode],
        visibility: hidden ? "hidden" : undefined,
      }}
    >
      <TilingLayer documentId={documentId} pageIndex={pageIndex} />
    </div>
  );
}

/** Low-resolution page bitmap under the tiles, painted before the first tile. */
function PagePreview({
  documentId,
  pageIndex,
  renderMode,
  hidden = false,
}: PageLayerProps & { renderMode: PdfRenderMode; hidden?: boolean }) {
  const documentState = useDocumentState(documentId);
  const page = documentState?.document?.pages?.[pageIndex];
  if (!page) return null;
  const longestEdge = Math.max(page.size.width, page.size.height);
  const scale =
    Number.isFinite(longestEdge) && longestEdge > 0
      ? Math.min(1, PAGE_PREVIEW_MAX_EDGE / longestEdge)
      : 1;

  return (
    <div
      aria-hidden
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        transition: "filter 0.25s ease",
        filter: PDF_RENDER_FILTERS[renderMode],
        visibility: hidden ? "hidden" : undefined,
      }}
    >
      <RenderLayer
        documentId={documentId}
        pageIndex={pageIndex}
        scale={scale}
        dpr={1}
        className="pdf-page-preview"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }}
      />
    </div>
  );
}

function PageTextSelection({
  documentId,
  pageIndex,
  readOnly,
  canCopy,
}: PageLayerProps & { readOnly: boolean; canCopy: boolean }) {
  return (
    <>
      <div
        className="pdf-selection-layer"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
        }}
      >
        <SelectionLayer
          documentId={documentId}
          pageIndex={pageIndex}
          background="var(--pdf-selection-bg)"
          selectionMenu={(props) => (
            <TextSelectionMenu
              {...props}
              readOnly={readOnly}
              canCopy={canCopy}
            />
          )}
        />
      </div>
      <TextSelectionHandler documentId={documentId} pageIndex={pageIndex} />
    </>
  );
}

interface FormFieldLayersProps extends PageGeometry {
  fileId?: string | null;
}

function FormFieldEditingOverlays({
  active,
  documentId,
  pageIndex,
  width,
  height,
  fileId,
}: FormFieldLayersProps & { active: boolean }) {
  if (!active) return null;
  return (
    <>
      {/* Create-mode: drag to place new fields */}
      <FormFieldCreationOverlay
        documentId={documentId}
        pageIndex={pageIndex}
        pageWidth={width}
        pageHeight={height}
        fileId={fileId}
      />
      {/* Modify-mode: select / move / resize existing fields */}
      <FormFieldEditOverlay
        documentId={documentId}
        pageIndex={pageIndex}
        pageWidth={width}
        pageHeight={height}
        fileId={fileId}
      />
    </>
  );
}

function FormFillLayers({
  enabled,
  editing,
  file,
  renderFilter,
  ...page
}: FormFieldLayersProps & {
  enabled: boolean;
  editing: boolean;
  file?: File | Blob;
  renderFilter?: string;
}) {
  if (!enabled) return null;
  return (
    <>
      {/* ButtonAppearanceOverlay: renders PDF-native button visuals as bitmaps */}
      {file && (
        <ButtonAppearanceOverlay
          pageIndex={page.pageIndex}
          pdfSource={file}
          pageWidth={page.width}
          pageHeight={page.height}
          renderFilter={renderFilter}
        />
      )}
      {/* FormFieldOverlay for interactive form filling */}
      <FormFieldOverlay
        documentId={page.documentId}
        pageIndex={page.pageIndex}
        pageWidth={page.width}
        pageHeight={page.height}
        fileId={page.fileId}
        renderFilter={renderFilter}
      />
      <FormFieldEditingOverlays active={editing} {...page} />
    </>
  );
}

interface AnnotationEditingLayersProps extends PageLayerProps {
  enableAnnotations: boolean;
  enableRedaction: boolean;
  showBakedAnnotations: boolean;
  onAnnotationMenuAnchor: (anchor: AnnotationMenuAnchor | null) => void;
}

function AnnotationEditingLayers({
  documentId,
  pageIndex,
  enableAnnotations,
  enableRedaction,
  showBakedAnnotations,
  onAnnotationMenuAnchor,
}: AnnotationEditingLayersProps) {
  if (!enableAnnotations && !enableRedaction) return null;
  return (
    <>
      {/* AnnotationLayer for annotation editing and annotation-based redactions */}
      <AnnotationLayer
        documentId={documentId}
        pageIndex={pageIndex}
        annotationRenderers={LINK_RENDERERS}
        selectionOutline={{ color: "#007ACC" }}
        selectionMenu={(props) => (
          <AnnotationSelectionMenu
            {...props}
            onAnchor={onAnnotationMenuAnchor}
          />
        )}
        style={
          !showBakedAnnotations
            ? {
                opacity: 0,
                pointerEvents: "none",
              }
            : undefined
        }
      />
      {enableRedaction && (
        <RedactionLayer
          documentId={documentId}
          pageIndex={pageIndex}
          selectionMenu={(props) => <RedactionSelectionMenu {...props} />}
        />
      )}
    </>
  );
}

function PageLayers({
  documentId,
  pageIndex,
  width,
  height,
  file,
  fileId,
  pdfRenderMode,
  enableFormFill,
  formsInBitmap,
  formEditingActive,
  pageLayer: PageLayer,
  enableAnnotations,
  annotationsReadOnly,
  canCopy,
  enableRedaction,
  showBakedAnnotations,
  onAnnotationMenuAnchor,
  signatureOverlay,
  readOnlySignaturePreviews,
}: PageGeometry & PageLayerOptions) {
  const { isAnnotationMode } = useViewer();
  const [covered, setCovered] = useState(false);
  const toolCovers = !!PageLayer && covered;
  const overlays = (
    <>
      <CustomSearchLayer documentId={documentId} pageIndex={pageIndex} />
      <PageTextSelection
        documentId={documentId}
        pageIndex={pageIndex}
        readOnly={annotationsReadOnly}
        canCopy={canCopy}
      />
      <FormFillLayers
        enabled={enableFormFill}
        editing={formEditingActive}
        file={file}
        documentId={documentId}
        pageIndex={pageIndex}
        width={width}
        height={height}
        fileId={fileId}
        renderFilter={PDF_RENDER_FILTERS[pdfRenderMode]}
      />
      {/* SignatureFieldOverlay: bitmaps of digital-signature appearances */}
      {file && (
        <SignatureFieldOverlay
          documentId={documentId}
          pageIndex={pageIndex}
          pdfSource={file}
          pageWidth={width}
          pageHeight={height}
          appearanceInBitmap={formsInBitmap}
          renderFilter={PDF_RENDER_FILTERS[pdfRenderMode]}
        />
      )}
      <AnnotationEditingLayers
        documentId={documentId}
        pageIndex={pageIndex}
        enableAnnotations={enableAnnotations}
        enableRedaction={enableRedaction}
        showBakedAnnotations={showBakedAnnotations}
        onAnnotationMenuAnchor={onAnnotationMenuAnchor}
      />
      {/* LinkLayer: uses EmbedPDF annotation state for link rendering */}
      <LinkLayer
        documentId={documentId}
        pageIndex={pageIndex}
        selectionActive={isAnnotationMode && !annotationsReadOnly}
        readOnly={annotationsReadOnly}
      />
      {file && (
        <StampGuideLayer
          pageIndex={pageIndex}
          pdfSource={file}
          pageWidth={width}
          pageHeight={height}
        />
      )}
      {readOnlySignaturePreviews && (
        <SignaturePreviewLayer
          pageIndex={pageIndex}
          pageWidth={width}
          pageHeight={height}
          previews={readOnlySignaturePreviews}
          readOnly
          placementMode={false}
          onChange={() => {}}
        />
      )}
      {/* Signature preview overlay (opt-in; off by default) */}
      {signatureOverlay && (
        <SignaturePreviewLayer
          pageIndex={pageIndex}
          pageWidth={width}
          pageHeight={height}
          {...signatureOverlay}
        />
      )}
    </>
  );
  // The preview and tiles keep their place in the tree and stay mounted, only
  // hidden, under a page tool: remounting them blanks the page while they
  // reload, on the way into the tool and again on the way out.
  return (
    <>
      <PagePreview
        documentId={documentId}
        pageIndex={pageIndex}
        renderMode={pdfRenderMode}
        hidden={toolCovers}
      />
      <PageTiles
        documentId={documentId}
        pageIndex={pageIndex}
        renderMode={pdfRenderMode}
        hidden={toolCovers}
      />
      {!toolCovers && overlays}
      {PageLayer && (
        <PageLayer
          pageIndex={pageIndex}
          width={width}
          height={height}
          onCovered={setCovered}
        />
      )}
    </>
  );
}

function ViewerPage({
  onPageLayout,
  restorePending,
  ...layers
}: PageGeometry & ViewerPageOptions) {
  const { documentId, pageIndex } = layers;
  return (
    <Rotate documentId={documentId} pageIndex={pageIndex}>
      <ViewerPagePointerProvider documentId={documentId} pageIndex={pageIndex}>
        <ViewerPageContainer
          documentId={documentId}
          pageIndex={pageIndex}
          width={layers.width}
          height={layers.height}
          onPageLayout={onPageLayout}
          restorePending={restorePending}
          clip={!layers.pageLayer}
        >
          <PageLayers {...layers} />
        </ViewerPageContainer>
      </ViewerPagePointerProvider>
    </Rotate>
  );
}

interface DocumentViewportProps {
  documentId: string;
  pageOptions: ViewerPageOptions;
  onScrollbarWidthChange?: (width: number) => void;
}

/** Reports the viewport's scrollbar width as it appears, goes or resizes. */
function ScrollbarWidthReporter({
  onChange,
}: {
  onChange: (width: number) => void;
}) {
  const viewportRef = useViewportElement();
  useEffect(() => {
    const el = viewportRef?.current;
    if (!el) return undefined;
    // A scrollbar coming or going resizes the content box, which this sees.
    const report = () => onChange(el.offsetWidth - el.clientWidth);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => {
      observer.disconnect();
      // Without a viewport there is no scrollbar to clear.
      onChange(0);
    };
  }, [viewportRef, onChange]);
  return null;
}

function DocumentViewport({
  documentId,
  pageOptions,
  onScrollbarWidthChange,
}: DocumentViewportProps) {
  return (
    <ViewerGlobalPointerProvider documentId={documentId}>
      <Viewport
        documentId={documentId}
        {...{ [VIEWER_VIEWPORT_ATTR]: "" }}
        style={{
          backgroundColor: "var(--c-bg)",
          height: "100%",
          width: "100%",
          maxHeight: "100%",
          maxWidth: "100%",
          overflow: "auto",
          position: "relative",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          contain: "strict",
        }}
      >
        {onScrollbarWidthChange && (
          <ScrollbarWidthReporter onChange={onScrollbarWidthChange} />
        )}
        <Scroller
          documentId={documentId}
          renderPage={({ width, height, pageIndex }) => (
            <ViewerPage
              key={`${documentId}-${pageIndex}`}
              documentId={documentId}
              pageIndex={pageIndex}
              width={width}
              height={height}
              {...pageOptions}
            />
          )}
        />
      </Viewport>
    </ViewerGlobalPointerProvider>
  );
}

interface DocumentCommentsProps {
  enabled: boolean;
  readOnly: boolean;
  documentId: string;
  fileName: string;
  authorName: string;
  visible: boolean;
  rightOffset: string;
}

function DocumentComments({
  enabled,
  readOnly,
  documentId,
  fileName,
  authorName,
  visible,
  rightOffset,
}: DocumentCommentsProps) {
  if (!enabled) return null;
  return (
    <CommentAuthorProvider displayName={authorName}>
      <CommentsSidebar
        key={documentId}
        readOnly={readOnly}
        documentId={documentId}
        fileName={fileName}
        visible={visible}
        rightOffset={rightOffset}
      />
    </CommentAuthorProvider>
  );
}

function AnnotationInteractionLock({
  documentId,
  readOnly,
}: {
  documentId: string;
  readOnly: boolean;
}) {
  const { provides } = useAnnotationCapability();
  useLayoutEffect(() => {
    const scope = provides?.forDocument(documentId);
    scope?.setLocked({
      type: readOnly ? LockModeType.All : LockModeType.None,
    });
    if (readOnly) scope?.setActiveTool(null);
  }, [provides, documentId, readOnly]);
  return null;
}

function fileNameFromUrl(url: string): string {
  const segment = url.split("/").pop()?.split("?")[0] ?? "";
  try {
    return decodeURIComponent(segment) || "document.pdf";
  } catch {
    // A stray "%" that is not an escape: keep the segment as written.
    return segment || "document.pdf";
  }
}

type EditingBridgesProps = Pick<
  LocalEmbedPDFProps,
  | "historyApiRef"
  | "signatureApiRef"
  | "annotationApiRef"
  | "redactionTrackerRef"
> & {
  enableAnnotations: boolean;
  enableRedaction: boolean;
  isManualRedactionMode: boolean;
  isSignMode: boolean;
  getAnnotationAnchor: (annotationId: string) => AnnotationMenuAnchor | null;
  onAnnotationDeleted: (anchor: AnnotationMenuAnchor) => void;
  deletedAnnotationMenu: AnnotationMenuAnchor | null;
  onDismissDeletedAnnotationMenu: () => void;
};

/** Bridges that exist only while annotations or redaction can edit the document. */
function EditingBridges({
  enableAnnotations,
  enableRedaction,
  isManualRedactionMode,
  isSignMode,
  historyApiRef,
  signatureApiRef,
  annotationApiRef,
  redactionTrackerRef,
  getAnnotationAnchor,
  onAnnotationDeleted,
  deletedAnnotationMenu,
  onDismissDeletedAnnotationMenu,
}: EditingBridgesProps) {
  const redactionActive = enableRedaction || isManualRedactionMode;
  if (!enableAnnotations && !redactionActive) return null;
  return (
    <>
      <HistoryAPIBridge ref={historyApiRef} />
      <AnnotationMenuEvents
        getAnchor={getAnnotationAnchor}
        onDeleted={onAnnotationDeleted}
      />
      <AnnotationDeletedMenu
        anchor={deletedAnnotationMenu}
        onDismiss={onDismissDeletedAnnotationMenu}
      />
      {/* Always render RedactionAPIBridge when in manual redaction mode so buttons can switch from annotation mode */}
      {redactionActive && <RedactionAPIBridge />}
      {/* Always render SignatureAPIBridge so annotation tools (draw) can be activated even when starting in redaction mode */}
      <SignatureAPIBridge ref={signatureApiRef} isSignMode={isSignMode} />
      {/* Pending redactions must remain available to Save & Leave in other editing tools. */}
      <RedactionPendingTracker ref={redactionTrackerRef} />
      {enableAnnotations && <AnnotationAPIBridge ref={annotationApiRef} />}
    </>
  );
}

function exportOriginalFile(
  pdfAccess: PdfAccess | undefined,
  file: File | Blob | undefined,
  urlSource: File | null,
): Blob | undefined {
  if (pdfAccess?.encrypted) return file;
  if (signedPdfEditsBlocked(pdfAccess)) return file ?? urlSource ?? undefined;
  return undefined;
}

const SLOW_LOAD_MS = 15_000;

/** True once `active` has stayed true for `ms`. A new `subject` restarts the wait. */
function useOverdue(active: boolean, ms: number, subject?: string): boolean {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setOverdue(true), ms);
    return () => {
      clearTimeout(timer);
      setOverdue(false);
    };
  }, [active, ms, subject]);
  return overdue;
}

export function LocalEmbedPDF({
  file,
  url,
  fileName,
  enableAnnotations = false,
  enableRedaction = false,
  enableFormFill = false,
  pdfAccessPending = false,
  formEditingActive = false,
  pageLayer = null,
  isManualRedactionMode = false,
  showBakedAnnotations = true,
  onSignatureAdded,
  signatureApiRef,
  annotationApiRef,
  historyApiRef,
  redactionTrackerRef,
  fileId,
  isCommentsSidebarVisible = false,
  commentsSidebarRightOffset = "0rem",
  isSignMode = false,
  pdfRenderMode = "normal",
  signaturePreviews,
  readOnlySignaturePreviews,
  signaturePreviewsReadOnly = false,
  signaturePlacementMode = false,
  signaturePlacementData,
  signaturePlacementType,
  onSignaturePreviewsChange,
  signatureOverlayApiRef,
  shouldSkipBytes,
  onPageLayout,
  onScrollbarWidthChange,
  onDocumentSwapped,
  onDocumentSwapFailed,
  onDocumentReady,
  onDocumentLoadFailed,
  onPasswordRequired,
  onRepair,
  repairingFileId,
  exportOriginal,
  exportProtect,
  restorePending = false,
  restoreRequest = null,
  onRestoreEvent,
}: LocalEmbedPDFProps) {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const {
    source: urlSource,
    stage: stageUrlSource,
    settle: settleUrlSource,
  } = useActiveUrlSource();
  const pdfAccess = usePdfAccess(file ?? urlSource ?? fileId);
  const permissionOverride =
    pdfAccess?.ownerAuthenticated === true ||
    (pdfAccess?.honorOwnerPasswords ?? config?.honorOwnerPasswords) === false;
  const annotationsReadOnly = pdfEditingLocked(pdfAccess) || !enableAnnotations;
  const [pdfUrl, setPdfUrl] = useState<string | null>(() => url ?? null);
  const [, setAnnotations] = useState<
    Array<{ id: string; pageIndex: number; rect: Rect }>
  >([]);
  const [commentAuthorName, setCommentAuthorName] = useState<string>("Guest");

  const {
    previews: localSignaturePreviews,
    change: handleSignaturePreviewsChange,
    reset: resetSignaturePreviews,
    undo: undoSignaturePreview,
    redo: redoSignaturePreview,
    canUndo: canUndoSignaturePreview,
    canRedo: canRedoSignaturePreview,
  } = useSignaturePreviewHistory(signaturePreviews);

  // Mount the overlay for controlled previews, placement mode, or once any
  // signature is placed — so leaving placement mode doesn't hide placements.
  const signatureOverlayEnabled =
    signaturePreviews !== undefined ||
    signaturePlacementMode ||
    localSignaturePreviews.length > 0;
  const [selectedSignatureId, setSelectedSignatureId] = useState<string | null>(
    null,
  );

  // Keep internal state in sync when the caller supplies controlled previews.
  useEffect(() => {
    if (signaturePreviews !== undefined) {
      resetSignaturePreviews(signaturePreviews);
    }
  }, [signaturePreviews, resetSignaturePreviews]);

  useEffect(() => {
    onSignaturePreviewsChange?.(localSignaturePreviews);
  }, [localSignaturePreviews, onSignaturePreviewsChange]);

  useImperativeHandle(
    signatureOverlayApiRef,
    () => ({
      getSignaturePreviews: () => localSignaturePreviews,
      clearPreviews: () => {
        resetSignaturePreviews([]);
        setSelectedSignatureId(null);
      },
      deleteSelected: () => {
        if (!selectedSignatureId) return;
        const next = localSignaturePreviews.filter(
          (p) => p.id !== selectedSignatureId,
        );
        setSelectedSignatureId(null);
        handleSignaturePreviewsChange(next);
      },
      hasSelected: () =>
        localSignaturePreviews.some(
          (preview) => preview.id === selectedSignatureId,
        ),
      undo: () => {
        if (!signaturePreviewsReadOnly) undoSignaturePreview();
      },
      redo: () => {
        if (!signaturePreviewsReadOnly) redoSignaturePreview();
      },
      canUndo: () => !signaturePreviewsReadOnly && canUndoSignaturePreview,
      canRedo: () => !signaturePreviewsReadOnly && canRedoSignaturePreview,
    }),
    [
      localSignaturePreviews,
      selectedSignatureId,
      resetSignaturePreviews,
      handleSignaturePreviewsChange,
      undoSignaturePreview,
      redoSignaturePreview,
      canUndoSignaturePreview,
      canRedoSignaturePreview,
      signaturePreviewsReadOnly,
    ],
  );

  useEffect(() => {
    if (!config?.enableLogin) return;
    accountService
      .getAccountData()
      .then((data) => {
        if (data?.username) setCommentAuthorName(data.username);
      })
      .catch(() => {
        /* not logged in or security disabled */
      });
  }, [config?.enableLogin]);

  // Stable key — avoids recreating the blob URL (and crashing ViewportPlugin) when
  // FileContext produces new File object references for the same file content.
  const fileStableKey =
    fileId ?? (file ? `${(file as File).name}-${file.size}` : null);
  const loadOwnerRef = useRef<{ key: string | null; generation: number }>({
    key: null,
    generation: 0,
  });
  useEffect(() => {
    const key = fileStableKey ?? url ?? null;
    const generation = loadOwnerRef.current.generation + 1;
    loadOwnerRef.current = { key, generation };
    return () => {
      // React may replay the effect for the same source. That is a retry, not a cancelled save.
      queueMicrotask(() => {
        if (
          key &&
          (loadOwnerRef.current.generation === generation ||
            loadOwnerRef.current.key !== key)
        ) {
          onDocumentLoadFailed?.(
            key,
            new Error("The document load was cancelled."),
          );
        }
      });
    };
  }, [fileStableKey, url, onDocumentLoadFailed]);

  // Keyed by fileStableKey to avoid recomputing on every FileContext re-render.
  const exportFileName = useMemo(() => {
    if (fileName) return fileName;
    if (file && "name" in file) return file.name;
    if (url) return fileNameFromUrl(url);
    return "document.pdf";
  }, [fileStableKey, fileName, url]);

  // The first document goes through the registry; replacements open in the
  // background and activate once ready, so the viewer never blanks.
  const [initialDocument, setInitialDocument] = useState<{
    name: string;
    fileKey: string;
    password?: string;
    honorOwnerPasswords?: boolean;
  } | null>(null);
  const [pendingDocument, setPendingDocument] = useState<{
    buffer: ArrayBuffer;
    name: string;
    fileKey: string;
    password?: string;
    honorOwnerPasswords?: boolean;
  } | null>(null);
  const [unreadableKey, setUnreadableKey] = useState<string | null>(null);
  // Held outside state so it can be dropped once the worker has its own copy;
  // otherwise a whole-file buffer stays on the main thread for the viewer's life.
  const initialBytesRef = useRef<ArrayBuffer | null>(null);
  // Bumped to read the source again after the bytes were released.
  const [reopenCount, setReopenCount] = useState(0);
  const initialDocumentOpenedRef = useRef(false);
  const openedContentKeyRef = useRef<string | null>(null);
  const openedPermissionOverrideRef = useRef(false);
  // Anchors survive deselection per annotation id, so a delete that happens
  // while no menu is open (keyboard, sidebar) still has somewhere to appear.
  const annotationAnchorsByIdRef = useRef<Map<string, AnnotationMenuAnchor>>(
    new Map(),
  );
  const [deletedAnnotationMenu, setDeletedAnnotationMenu] =
    useState<AnnotationMenuAnchor | null>(null);
  const handleAnnotationMenuAnchor = useCallback(
    (anchor: AnnotationMenuAnchor | null) => {
      if (anchor) {
        annotationAnchorsByIdRef.current.set(anchor.annotationId, anchor);
      }
    },
    [],
  );
  const getAnnotationAnchor = useCallback(
    (annotationId: string) =>
      // Only the anchor keyed by this annotation: falling back to the
      // last-open menu would pin a deletion to another annotation's spot.
      annotationAnchorsByIdRef.current.get(annotationId) ?? null,
    [],
  );
  const handleAnnotationDeleted = useCallback(
    (anchor: AnnotationMenuAnchor) => setDeletedAnnotationMenu(anchor),
    [],
  );
  const dismissDeletedAnnotationMenu = useCallback(
    () => setDeletedAnnotationMenu(null),
    [],
  );
  // The published blob URL is revoked by its replacement or on unmount, never
  // by the effect run that decided to skip a swap.
  const publishedObjectUrlRef = useRef<string | null>(null);
  const revokeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reads bytes on the main thread for the worker, and lands bytes plus URL in
  // one commit so the registry rebuilds once per replacement.
  useEffect(() => {
    const sourceKey = file ? fileStableKey : (url ?? null);
    if (
      sourceKey &&
      openedPermissionOverrideRef.current === permissionOverride &&
      (openedContentKeyRef.current === sourceKey ||
        (file && shouldSkipBytes?.(sourceKey)))
    ) {
      // The live document already shows this save; swapping the bytes would
      // reopen it and lose the scroll position for no visual gain.
      openedContentKeyRef.current = sourceKey;
      setProtectedShownKey((shown) => (shown === null ? null : sourceKey));
      return;
    }
    setUnreadableKey(null);
    let cancelled = false;
    let objectUrl: string | null = null;
    const openDocument = (
      buffer: ArrayBuffer,
      name: string,
      contentKey: string | null,
    ) => {
      // A repeat run for the same content (a rename, a FileContext churn) must
      // not reopen the document.
      if (
        !contentKey ||
        (openedContentKeyRef.current === contentKey &&
          openedPermissionOverrideRef.current === permissionOverride)
      )
        return;
      openedPermissionOverrideRef.current = permissionOverride;
      openedContentKeyRef.current = contentKey;
      if (!initialDocumentOpenedRef.current) {
        initialDocumentOpenedRef.current = true;
        initialBytesRef.current = buffer;
        setInitialDocument({
          name,
          fileKey: contentKey,
          password: pdfAccess?.password,
          honorOwnerPasswords:
            pdfAccess?.honorOwnerPasswords ?? config?.honorOwnerPasswords,
        });
        return;
      }
      setPendingDocument({
        buffer,
        name,
        fileKey: contentKey,
        password: pdfAccess?.password,
        honorOwnerPasswords:
          pdfAccess?.honorOwnerPasswords ?? config?.honorOwnerPasswords,
      });
    };
    const fail = (source: string) => (err: unknown) => {
      if (cancelled) return;
      const key = fileStableKey ?? url;
      if (key) {
        setUnreadableKey(key);
        onDocumentLoadFailed?.(key, err);
      }
      console.error(
        `[LocalEmbedPDF] Failed to read ${source} arrayBuffer:`,
        err,
      );
    };
    if (file && typeof file.arrayBuffer === "function") {
      file
        .arrayBuffer()
        .then((buf) => {
          if (cancelled) return;
          bindPdfViewerSource(buf, file);
          objectUrl = URL.createObjectURL(file);
          const previous = publishedObjectUrlRef.current;
          publishedObjectUrlRef.current = objectUrl;
          openDocument(buf, exportFileName, fileStableKey);
          setPdfUrl(objectUrl);
          if (previous && previous !== objectUrl) {
            URL.revokeObjectURL(previous);
          }
        })
        .catch(fail("file"));
    } else if (url) {
      setPdfUrl(url);
      fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error("Unable to read PDF");
          return r.blob();
        })
        .then(async (blob) => {
          const source = new File([blob], exportFileName, {
            type: "application/pdf",
          });
          const buf = await source.arrayBuffer();
          if (!cancelled) {
            bindPdfViewerSource(buf, source);
            stageUrlSource(url, source, !initialDocumentOpenedRef.current);
            openDocument(buf, exportFileName, url);
          }
        })
        .catch(fail("url"));
    } else {
      initialDocumentOpenedRef.current = false;
      openedContentKeyRef.current = null;
      initialBytesRef.current = null;
      setInitialDocument(null);
      setPendingDocument(null);
      setPdfUrl(null);
    }
    return () => {
      cancelled = true;
      // Revokes only URLs that never reached state; the published one is
      // replaced or revoked on real unmount below.
      if (objectUrl && publishedObjectUrlRef.current !== objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [
    file ? fileStableKey : null,
    url,
    shouldSkipBytes,
    exportFileName,
    permissionOverride,
    onDocumentLoadFailed,
    reopenCount,
  ]);

  useEffect(() => {
    // A pending revocation belongs to a previous mount of this effect; cancel
    // it so React's strict-mode simulated unmount cannot revoke the live URL.
    if (revokeTimerRef.current !== null) {
      clearTimeout(revokeTimerRef.current);
      revokeTimerRef.current = null;
    }
    return () => {
      revokeTimerRef.current = setTimeout(() => {
        revokeTimerRef.current = null;
        const urlToRevoke = publishedObjectUrlRef.current;
        publishedObjectUrlRef.current = null;
        if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
      }, 0);
    };
  }, []);

  // The document on screen outlives its file until a replacement lands, so a protected one
  // blocks export while the file already differs: its plaintext would leave unprotected.
  const [protectedShownKey, setProtectedShownKey] = useState<string | null>(
    null,
  );
  const protectedKeysRef = useRef(new Set<string>());
  if (exportProtect && fileStableKey)
    protectedKeysRef.current.add(fileStableKey);
  const noteShown = useCallback((fileKey: string) => {
    setProtectedShownKey(
      protectedKeysRef.current.has(fileKey) ? fileKey : null,
    );
  }, []);
  const protectedOutgoing =
    protectedShownKey !== null &&
    (protectedShownKey !== fileStableKey || !exportProtect);

  const [swapAnnouncement, setSwapAnnouncement] = useState<string | null>(null);
  const handleDocumentReady = useCallback(
    (fileKey: string) => {
      // Loaded documents cannot be retried, so EmbedPDF never reads the bytes again.
      initialBytesRef.current = null;
      noteShown(fileKey);
      onDocumentReady?.(fileKey);
    },
    [onDocumentReady, noteShown],
  );
  const handleDocumentLoadFailed = useCallback(
    (fileKey: string, error: unknown) => {
      onDocumentLoadFailed?.(fileKey, error);
    },
    [onDocumentLoadFailed],
  );

  const handleDocumentSwapped = useCallback(
    (documentId: string, fileKey: string) => {
      settleUrlSource(fileKey, true);
      noteShown(fileKey);
      onDocumentReady?.(fileKey);
      onDocumentSwapped?.(documentId);
      setPendingDocument((pending) =>
        pending?.fileKey === fileKey ? null : pending,
      );
      setSwapAnnouncement(t("viewer.documentUpdated", "Document updated"));
      setTimeout(() => setSwapAnnouncement(null), 3000);
    },
    [noteShown, onDocumentReady, onDocumentSwapped, settleUrlSource, t],
  );
  const handleDocumentSwapFailed = useCallback(
    (fileKey: string, error: unknown) => {
      // The outgoing document stays active; the replacement never landed.
      console.warn(
        "[LocalEmbedPDF] Replacement document failed to open:",
        error,
      );
      settleUrlSource(fileKey, false);
      onDocumentLoadFailed?.(fileKey, error);
      if (fileKey === fileStableKey) onDocumentSwapFailed?.(error);
      setPendingDocument((pending) =>
        pending?.fileKey === fileKey ? null : pending,
      );
    },
    [
      onDocumentLoadFailed,
      onDocumentSwapFailed,
      fileStableKey,
      settleUrlSource,
    ],
  );

  useEffect(() => {
    // A replacement document has no relation to the deleted annotation.
    setDeletedAnnotationMenu(null);
    annotationAnchorsByIdRef.current.clear();
  }, [fileStableKey]);

  // Null while access is pending, so a new version keeps the last known setting.
  const renderWithForms = pdfAccessPending ? null : !enableFormFill;
  // What the bitmap holds right now: the last decided value, kept through a pending check.
  const [formsInBitmap, setFormsInBitmap] = useState(renderWithForms ?? false);
  if (renderWithForms !== null && renderWithForms !== formsInBitmap) {
    setFormsInBitmap(renderWithForms);
  }

  // The registry is built from the viewer's first source; later bytes arrive
  // through DocumentSwapBridge, so no replacement may change that identity.
  // Create plugins configuration
  const plugins = useMemo(() => {
    if (!initialDocument) return [];
    // Without bytes the registry starts empty, and the effect below reopens.
    const initialDocuments: InitialDocumentOptions[] = initialBytesRef.current
      ? [
          {
            // Read when EmbedPDF opens or retries the document, so this config
            // does not keep the bytes alive after initialBytesRef is cleared.
            get buffer() {
              return initialBytesRef.current ?? new ArrayBuffer(0);
            },
            name: initialDocument.name,
            password: initialDocument.password,
            permissions: {
              enforceDocumentPermissions:
                initialDocument.honorOwnerPasswords !== false,
            },
          },
        ]
      : [];

    // Calculate 3.5rem in pixels dynamically based on root font size
    const rootFontSize = parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    const viewportGap = rootFontSize * 3.5;

    return [
      createPluginRegistration(DocumentManagerPluginPackage, {
        initialDocuments,
      }),
      createPluginRegistration(ViewportPluginPackage, {
        viewportGap,
      }),
      // Register spread plugin before scroll and zoom plugins that depend on it
      createPluginRegistration(SpreadPluginPackage, {
        defaultSpreadMode: SpreadMode.None,
      }),
      createPluginRegistration(ScrollPluginPackage, {
        // Keep pages either side mounted so their previews are ready.
        defaultBufferSize: 4,
      }),
      createPluginRegistration(RenderPluginPackage, {
        // RenderFormsBridge syncs withForms at runtime, so access changes never rebuild the registry.
        withForms: renderWithForms ?? false,
        withAnnotations: false,
      }),

      // Register interaction manager (required for zoom and selection features)
      createPluginRegistration(InteractionManagerPluginPackage),

      // Register selection plugin (depends on InteractionManager)
      createPluginRegistration(SelectionPluginPackage, {
        marquee: { enabled: false },
        toleranceFactor: 3,
      }),

      // Register history plugin for undo/redo (recommended for annotations)
      // Always register for reading existing annotations
      createPluginRegistration(HistoryPluginPackage),

      // Register annotation plugin (depends on InteractionManager, Selection, History)
      // Always register for reading existing annotations like links
      createPluginRegistration(AnnotationPluginPackage, {
        annotationAuthor: "Digital Signature",
        autoCommit: true,
        deactivateToolAfterCreate: false,
        selectAfterCreate: true,
      }),

      // Register redaction plugin (depends on InteractionManager, Selection, History)
      // Always register for redaction functionality
      createPluginRegistration(RedactionPluginPackage, {
        useAnnotationMode: true,
        drawBlackBoxes: false,
      }),

      createPluginRegistration(PanPluginPackage, VIEWER_PAN_CONFIG),

      // Register zoom plugin with configuration
      createPluginRegistration(ZoomPluginPackage, {
        defaultZoomLevel: ZoomMode.FitWidth,
        minZoom: 0.2,
        maxZoom: 5.0,
      }),

      // Register tiling plugin (depends on Render, Scroll, Viewport)
      createPluginRegistration(TilingPluginPackage, {
        tileSize: 768,
        overlapPx: 5,
        extraRings: 1,
      }),

      // Register search plugin for text search
      createPluginRegistration(SearchPluginPackage),

      // Register thumbnail plugin for page thumbnails
      createPluginRegistration(ThumbnailPluginPackage),

      // Register bookmark plugin for PDF outline support
      createPluginRegistration(BookmarkPluginPackage),

      // Register attachment plugin for PDF attachments support
      createPluginRegistration(AttachmentPluginPackage),

      // Register rotate plugin
      createPluginRegistration(RotatePluginPackage),

      // Register export plugin for downloading PDFs
      createPluginRegistration(ExportPluginPackage, {
        defaultFileName: exportFileName,
      }),

      createPluginRegistration(PrintPluginPackage),
    ];
  }, [initialDocument]);

  // A config rebuilt after the bytes were released (a hot reload) gives the
  // new registry no document, so open it again from the source.
  useEffect(() => {
    if (!initialDocument || initialBytesRef.current) return;
    initialDocumentOpenedRef.current = false;
    openedContentKeyRef.current = null;
    setInitialDocument(null);
    setReopenCount((count) => count + 1);
  }, [plugins, initialDocument]);

  const fontFallbackConfig = useFontFallbackConfig();

  const {
    engine: workerEngine,
    isLoading,
    error,
  } = useLocalPdfiumEngine({
    wasmUrl: pdfiumWasmUrl,
    fontFallback: fontFallbackConfig,
  });
  const engine = useMemo(
    () => (workerEngine ? withPdfViewerAccess(workerEngine) : null),
    [workerEngine],
  );

  useEffect(() => {
    const key = fileStableKey ?? url;
    if (error && key) onDocumentLoadFailed?.(key, error);
  }, [error, fileStableKey, url, onDocumentLoadFailed]);

  const hasInput = Boolean(file || url);
  const isInputReady = Boolean(initialDocument);
  const inputKey = fileStableKey ?? url;
  const inputUnreadable = unreadableKey !== null && unreadableKey === inputKey;
  const engineTimeout = useOverdue(isLoading, SLOW_LOAD_MS);
  // WebKit can leave a read of a stored file pending forever instead of failing it.
  const readTimeout = useOverdue(
    hasInput && !isInputReady && !inputUnreadable && !isLoading,
    SLOW_LOAD_MS,
    inputKey ?? undefined,
  );

  if (!file && !url) {
    return (
      <Center h="100%" w="100%">
        <Stack align="center" gap="md">
          <div style={{ fontSize: "24px" }}>📄</div>
          <Text c="dimmed" size="sm">
            {t("viewer.noPdfProvided", "No PDF provided")}
          </Text>
        </Stack>
      </Center>
    );
  }

  // Check if the file is actually a PDF
  if (file && !isPdfFile(file)) {
    const fileName = "name" in file ? file.name : t("viewer.unknownFile");
    return (
      <Center h="100%" w="100%">
        <Stack align="center" gap="md">
          <div style={{ fontSize: "48px" }}>📄</div>
          <Text size="lg" fw={600} c="dimmed">
            {t("viewer.cannotPreviewFile")}
          </Text>
          <Text
            c="dimmed"
            size="sm"
            style={{ textAlign: "center", maxWidth: "400px" }}
          >
            {t("viewer.onlyPdfSupported")}
          </Text>
          <PrivateContent>
            <Text c="dimmed" size="xs" style={{ fontFamily: "monospace" }}>
              {fileName}
            </Text>
          </PrivateContent>
        </Stack>
      </Center>
    );
  }

  // Checked before the loading screen: a rejected engine import leaves `engine`
  // null, so the loader would otherwise hide the error forever.
  if (error) {
    return (
      <Center h="100%" w="100%">
        <Stack align="center" gap="md">
          <div style={{ fontSize: "24px" }}>⚠️</div>
          <Text c="red" size="sm">
            {t(
              "viewer.engineLoadError",
              "Failed to initialize PDF viewer engine",
            )}
          </Text>
          <Text c="dimmed" size="xs">
            {error.message}
          </Text>
        </Stack>
      </Center>
    );
  }

  if (inputUnreadable && !isInputReady) {
    return (
      <Center h="100%" w="100%">
        <Stack align="center" gap="md" role="alert">
          <Text c="var(--c-danger)" size="sm">
            {t("viewer.fileUnreadable", "This file couldn't be read")}
          </Text>
          <Text
            c="dimmed"
            size="xs"
            style={{ textAlign: "center", maxWidth: "360px" }}
          >
            {t(
              "viewer.fileUnreadableHint",
              "Close it and open it again. If that doesn't work, upload the file again.",
            )}
          </Text>
        </Stack>
      </Center>
    );
  }

  if (isLoading || !engine || (hasInput && !isInputReady)) {
    return (
      <Center h="100%" w="100%">
        <Stack align="center" gap="md">
          <Loader size="lg" />
          <Text c="dimmed" size="sm">
            {t("viewer.loadingEngine", "Loading PDF Engine...")}
          </Text>
          {engineTimeout && (
            <Text
              c="var(--color-red-dark)"
              size="xs"
              style={{ textAlign: "center", maxWidth: "360px" }}
            >
              {t(
                "viewer.engineSlowWarning",
                "PDF engine initialization is taking longer than expected. Please check your browser WebAssembly and Worker settings, or reload the page.",
              )}
            </Text>
          )}
          {readTimeout && (
            <Text
              c="dimmed"
              size="xs"
              style={{ textAlign: "center", maxWidth: "360px" }}
            >
              {t(
                "viewer.fileSlowWarning",
                "This file is taking longer than expected to open. If it doesn't appear, reload the page or upload the file again.",
              )}
            </Text>
          )}
        </Stack>
      </Center>
    );
  }

  const handleInitialized = async (registry: PluginRegistry) => {
    // v2.0: Use registry.getPlugin() to access plugin APIs
    const annotationPlugin = registry.getPlugin("annotation");
    if (!annotationPlugin || !annotationPlugin.provides) return;

    const annotationApi = annotationPlugin.provides();
    if (!annotationApi) return;

    const rotateApi = registry.getPlugin("rotate")?.provides?.() as
      | { getRotation(): number }
      | undefined;
    registerAnnotationTools(annotationApi, () => rotateApi?.getRotation() ?? 0);

    annotationApi.onAnnotationEvent((event: AnnotationEvent) => {
      if (event.type === "create" && event.committed) {
        setAnnotations((prev) => [
          ...prev,
          {
            id: event.annotation.id,
            pageIndex: event.pageIndex,
            rect: event.annotation.rect,
          },
        ]);

        // If the annotation doesn't have customData.toolId, patch it from the active tool.
        // EmbedPDF doesn't always persist customData from setToolDefaults into created annotations.
        const annotationId = event.annotation.id;
        const existingCustomData = (
          event.annotation as unknown as {
            customData?: Record<string, unknown>;
          }
        ).customData;
        if (annotationId && !existingCustomData?.toolId) {
          const activeTool = (
            annotationApi as unknown as {
              getActiveTool?: () => { id: string } | null;
            }
          ).getActiveTool?.();
          if (activeTool?.id && activeTool.id !== "select") {
            (
              annotationApi as unknown as {
                updateAnnotation?: (
                  page: number,
                  id: string,
                  patch: Record<string, unknown>,
                ) => void;
              }
            ).updateAnnotation?.(event.pageIndex, annotationId, {
              customData: {
                ...(existingCustomData ?? {}),
                toolId: activeTool.id,
              },
            });
          }
        }

        // Auto-select the annotation after creation so the selection menu appears immediately,
        // letting users discover the editing options before they click away.
        if (annotationId) {
          (
            annotationApi as unknown as {
              selectAnnotation?: (pageIndex: number, id: string) => void;
            }
          ).selectAnnotation?.(event.pageIndex, annotationId);
        }

        if (onSignatureAdded) {
          onSignatureAdded(event.annotation);
        }
      } else if (event.type === "delete" && event.committed) {
        setAnnotations((prev) =>
          prev.filter((ann) => ann.id !== event.annotation.id),
        );
      }
    });
  };

  const pageOptions: ViewerPageOptions = {
    file,
    fileId,
    pdfRenderMode,
    enableFormFill,
    formsInBitmap,
    formEditingActive,
    pageLayer,
    enableAnnotations: true,
    annotationsReadOnly,
    canCopy: pdfAllows(pdfAccess, PdfPermissionFlag.CopyContents),
    enableRedaction,
    showBakedAnnotations,
    onAnnotationMenuAnchor: handleAnnotationMenuAnchor,
    readOnlySignaturePreviews,
    signatureOverlay: signatureOverlayEnabled
      ? {
          previews: localSignaturePreviews,
          readOnly: signaturePreviewsReadOnly,
          placementMode: signaturePlacementMode,
          placementData: signaturePlacementData,
          placementType: signaturePlacementType,
          onChange: handleSignaturePreviewsChange,
          selectedId: selectedSignatureId,
          onSelect: setSelectedSignatureId,
        }
      : null,
    onPageLayout,
    restorePending,
  };

  // Wrap your UI with the <EmbedPDF> provider
  return (
    <PrivateContent>
      <div
        aria-busy={pendingDocument !== null}
        style={{
          height: "100%",
          width: "100%",
          position: "relative",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
        }}
      >
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {swapAnnouncement}
        </span>
        {inputUnreadable && (
          <div
            style={{
              position: "absolute",
              top: "3rem", // clears the reader's file-name pill
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 10,
            }}
          >
            <Banner
              tone="danger"
              title={t(
                "viewer.versionUnreadable",
                "This version couldn't be read",
              )}
              description={t(
                "viewer.versionUnreadableHint",
                "The pages shown are from the version you had open before.",
              )}
            />
          </div>
        )}
        <EmbedPDF
          engine={engine}
          plugins={plugins}
          onInitialized={handleInitialized}
        >
          <InitialDocumentLoadBridge
            fileKey={initialDocument?.fileKey ?? url ?? null}
            onReady={handleDocumentReady}
            onFailed={handleDocumentLoadFailed}
          />
          <DocumentSwapBridge
            pending={pendingDocument}
            onSwapped={handleDocumentSwapped}
            onFailed={handleDocumentSwapFailed}
          />
          <DocumentRestoreBridge
            request={restoreRequest}
            restorePending={restorePending}
            onEvent={onRestoreEvent}
          />
          <RenderFormsBridge withForms={renderWithForms} />
          <ZoomAPIBridge />
          <ScrollAPIBridge />
          <SelectionAPIBridge
            canCopy={pdfAllows(pdfAccess, PdfPermissionFlag.CopyContents)}
          />
          <FormCreationInteractionLock />
          <ViewerInteractionLock active={pageLayer != null} />
          <PanAPIBridge />
          <SpreadAPIBridge />
          <SearchAPIBridge />
          <ThumbnailAPIBridge />
          <RotateAPIBridge />
          <EditingBridges
            enableAnnotations={enableAnnotations}
            enableRedaction={enableRedaction}
            isManualRedactionMode={
              isManualRedactionMode && !annotationsReadOnly
            }
            isSignMode={isSignMode}
            historyApiRef={historyApiRef}
            signatureApiRef={signatureApiRef}
            annotationApiRef={annotationApiRef}
            redactionTrackerRef={redactionTrackerRef}
            getAnnotationAnchor={getAnnotationAnchor}
            onAnnotationDeleted={handleAnnotationDeleted}
            deletedAnnotationMenu={deletedAnnotationMenu}
            onDismissDeletedAnnotationMenu={dismissDeletedAnnotationMenu}
          />
          <PdfPasswordBridge
            fileId={file && isStirlingFile(file) ? file.fileId : undefined}
            password={pdfAccess?.password}
            onPasswordRequired={onPasswordRequired}
          />
          <ExportAPIBridge
            originalFile={
              exportOriginal ?? exportOriginalFile(pdfAccess, file, urlSource)
            }
            disabled={
              pendingDocument !== null ||
              protectedOutgoing ||
              (pdfAccess?.encrypted && !file) ||
              (signedPdfEditsBlocked(pdfAccess) && !file && !urlSource)
            }
            protect={exportProtect}
          />
          <BookmarkAPIBridge />
          <AttachmentAPIBridge />
          <PrintAPIBridge
            file={file}
            url={pdfUrl}
            fileName={fileName}
            canPrint={canPrintPdf(pdfAccess)}
          />
          <DocumentPermissionsAPIBridge
            isEncrypted={pdfAccess?.encrypted ?? true}
            isOwnerUnlocked={pdfAccess?.ownerAuthenticated}
            honorOwnerPasswords={pdfAccess?.honorOwnerPasswords}
            permissions={pdfAccess?.permissions ?? 0}
          />
          <DocumentReadyWrapper
            onRepair={
              onRepair && file && isStirlingFile(file)
                ? () => onRepair(file.fileId)
                : undefined
            }
            repairing={
              !!file && isStirlingFile(file) && repairingFileId === file.fileId
            }
            fallback={
              <Center style={{ height: "100%", width: "100%" }}>
                <ToolLoadingFallback />
              </Center>
            }
          >
            {(documentId) => (
              <>
                <AnnotationInteractionLock
                  documentId={documentId}
                  readOnly={annotationsReadOnly}
                />
                <DocumentViewport
                  documentId={documentId}
                  pageOptions={pageOptions}
                  onScrollbarWidthChange={onScrollbarWidthChange}
                />
                <DocumentComments
                  enabled
                  readOnly={annotationsReadOnly}
                  documentId={documentId}
                  fileName={exportFileName}
                  authorName={commentAuthorName}
                  visible={isCommentsSidebarVisible}
                  rightOffset={commentsSidebarRightOffset}
                />
              </>
            )}
          </DocumentReadyWrapper>
        </EmbedPDF>
      </div>
    </PrivateContent>
  );
}
