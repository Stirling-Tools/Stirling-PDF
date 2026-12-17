import { memo, useRef } from "react";
import { useSeen } from "../../hooks/useSmallHooks";
import type { PDFDocumentProxy } from "../../lib/pdf";
import { PageCanvas } from "./PageCanvas";
import { PageOverlay, type OverlayProps } from "./PageOverlay";

interface Props extends Omit<OverlayProps, "w" | "h"> {
  pdf: PDFDocumentProxy;
  page: number;
  width: number;
  aspect: number;
  route?: string;
}

function PdfPageInner({ pdf, page, width, aspect, route, ...overlay }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const height = Math.round(width * aspect);
  return (
    <section className="page" data-page={page} ref={ref} style={{ width, height }}>
      {seen && <PageCanvas pdf={pdf} page={page} width={width} />}
      {seen && <PageOverlay {...overlay} w={width} h={height} />}
      <div className="page-tag">
        Page {page}
        {route ? <span className="page-route"> {route}</span> : null}
      </div>
    </section>
  );
}

export const PdfPage = memo(PdfPageInner);
