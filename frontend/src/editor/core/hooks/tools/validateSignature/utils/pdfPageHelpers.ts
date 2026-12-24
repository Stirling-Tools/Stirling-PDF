import {
  PdfiumDocument,
  PdfiumFont,
  PdfiumImage,
  PdfiumPage,
} from "@editor/services/pdfiumDocBuilder";
import type { TFunction } from "i18next";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";

interface StartPageParams {
  doc: PdfiumDocument;
  font: PdfiumFont;
  fontBold: PdfiumFont;
  marginX: number;
  marginY: number;
  contentWidth: number;
  pageWidth: number;
  pageHeight: number;
  title: string;
  isContinuation: boolean;
  t: TFunction<"translation">;
}

const CONTINUATION_HEADING_HEIGHT = 36;

export const startReportPage = ({
  doc,
  font,
  fontBold,
  marginX,
  marginY,
  pageWidth,
  pageHeight,
  title,
  isContinuation,
  t,
}: StartPageParams) => {
  const page = doc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginY;

  if (isContinuation) {
    const heading = `${title} - ${t("validateSignature.report.continued", "Continued")}`;
    page.drawText(heading, {
      x: marginX,
      y: cursorY - 18,
      size: 12,
      font: fontBold,
      color: colorPalette.textMuted,
    });
    cursorY -= CONTINUATION_HEADING_HEIGHT;
  }

  const pageLabel = `${t("validateSignature.report.page", "Page")} ${doc.getPageCount()}`;
  page.drawText(pageLabel, {
    x: pageWidth - marginX - font.widthOfTextAtSize(pageLabel, 9),
    y: marginY / 2,
    size: 9,
    font,
    color: colorPalette.textMuted,
  });

  page.drawText(
    t("validateSignature.report.footer", "Validated via Stirling PDF"),
    {
      x: marginX,
      y: marginY / 2,
      size: 9,
      font,
      color: colorPalette.textMuted,
    },
  );

  return { page, cursorY };
};

/**
 * One file's pages in the signature report. A block asks for its height with `ensureSpace` before
 * drawing at `cursorY`, and moves to a continuation page if it would reach below `bottomY`.
 */
export class ReportPager {
  page: PdfiumPage;
  cursorY: number;
  readonly bottomY: number;
  private readonly params: Omit<StartPageParams, "isContinuation">;

  constructor(
    params: Omit<StartPageParams, "isContinuation">,
    bottomY: number,
  ) {
    this.params = params;
    this.bottomY = bottomY;
    ({ page: this.page, cursorY: this.cursorY } = startReportPage({
      ...params,
      isContinuation: false,
    }));
  }

  /** Height of the tallest block a continuation page holds; a taller one must be cut to fit. */
  get maxBlockHeight(): number {
    const { pageHeight, marginY } = this.params;
    return pageHeight - marginY - CONTINUATION_HEADING_HEIGHT - this.bottomY;
  }

  newPage(): void {
    ({ page: this.page, cursorY: this.cursorY } = startReportPage({
      ...this.params,
      isContinuation: true,
    }));
  }

  ensureSpace(height: number): void {
    if (this.cursorY - height < this.bottomY) this.newPage();
  }
}

export const createThumbnailLoader = (doc: PdfiumDocument) => {
  const cache = new Map<string, { image: PdfiumImage } | null>();

  return async (url: string) => {
    if (cache.has(url)) {
      return cache.get(url) ?? null;
    }

    try {
      const response = await fetch(url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") || "";
      let image: PdfiumImage;

      if (contentType.includes("png")) {
        image = await doc.embedPng(bytes);
      } else if (contentType.includes("jpeg") || contentType.includes("jpg")) {
        image = await doc.embedJpg(bytes);
      } else {
        try {
          image = await doc.embedPng(bytes);
        } catch {
          image = await doc.embedJpg(bytes);
        }
      }

      const result = { image };
      cache.set(url, result);
      return result;
    } catch (error) {
      console.warn("[validateSignature] Failed to load thumbnail", error);
      cache.set(url, null);
      return null;
    }
  };
};
