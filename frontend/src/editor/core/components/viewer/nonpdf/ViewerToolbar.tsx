import { createContext, useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { WorkbenchBarSlot } from "@editor/components/viewer/nonpdf/WorkbenchBarSlot";
import { useIsMobile, useIsPhone } from "@editor/hooks/useIsMobile";
import "@editor/components/viewer/nonpdf/nonpdf.css";

/** Opens the Convert tool for the file on screen; null when it cannot convert. */
export const ConvertToPdfContext = createContext<(() => void) | null>(null);

interface ViewerToolbarProps {
  /** Facts about the file: size, line count, page count. Left out on phones. */
  info?: ReactNode;
  children?: ReactNode;
}

/**
 * Puts a non-PDF viewer's controls in the workbench bar's tool row, where a
 * PDF's are; on phones they are drawn in place, so render it above the content.
 * Render one at a time: its slots have fixed ids.
 */
export function ViewerToolbar({ info, children }: ViewerToolbarProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const isPhone = useIsPhone();
  const convertToPdf = useContext(ConvertToPdfContext);

  return (
    <>
      {info && !isMobile && (
        <WorkbenchBarSlot id="nonpdf-info" section="row-start" order={10}>
          <span className="nonpdf-bar-info">{info}</span>
        </WorkbenchBarSlot>
      )}
      {children &&
        (isPhone ? (
          <div className="nonpdf-phone-controls">{children}</div>
        ) : (
          <WorkbenchBarSlot id="nonpdf-controls" section="middle" order={10}>
            {children}
          </WorkbenchBarSlot>
        ))}
      {convertToPdf && (
        <WorkbenchBarSlot id="nonpdf-convert" section="row-end" order={50}>
          <BarButton
            icon="file-pdf"
            label={t("viewer.nonPdf.convertToPdf", "Convert to PDF")}
            onClick={convertToPdf}
          />
        </WorkbenchBarSlot>
      )}
    </>
  );
}
