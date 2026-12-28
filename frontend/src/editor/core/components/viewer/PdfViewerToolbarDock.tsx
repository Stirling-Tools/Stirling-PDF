import { registerFeedbackTagObstacle } from "@editor/components/feedback/feedbackTagObstacle";
import { PdfViewerToolbar } from "@editor/components/viewer/PdfViewerToolbar";

interface PdfViewerToolbarDockProps {
  /** Width of the panels to the right of the pages, which the bar stays clear of. */
  rightInsetRem?: number;
  scrollbarWidth?: number;
}

/**
 * The page and zoom bar, floating at the foot of the pages. It is positioned
 * against the nearest ancestor with layout containment. The bar works through
 * the viewer's scroll, zoom and rotation bridges, so something must register them.
 */
export function PdfViewerToolbarDock({
  rightInsetRem = 0,
  scrollbarWidth = 0,
}: PdfViewerToolbarDockProps) {
  return (
    <div
      className="pdf-viewer-toolbar-dock"
      style={{
        position: "fixed",
        // Gutter matching the workbench rails, so the bar reads as a
        // floating card rather than one welded to the viewport edge.
        bottom: "0.5rem",
        left: 0,
        // Centres on the pages: clear of the side panels (always on the
        // right) and the scrollbar (on the inline end, so left in RTL). As
        // the toolbar's size container, a narrow dock drops controls
        // rather than overlapping a panel.
        right: `${rightInsetRem}rem`,
        paddingInlineEnd: `${scrollbarWidth}px`,
        transition: "right 0.3s ease",
        zIndex: 50,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        background: "transparent",
      }}
    >
      <div ref={registerFeedbackTagObstacle} style={{ pointerEvents: "auto" }}>
        <PdfViewerToolbar />
      </div>
    </div>
  );
}
