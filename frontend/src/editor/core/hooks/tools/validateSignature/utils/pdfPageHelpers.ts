import {
  PdfiumDocument,
  PdfiumFont,
  PdfiumImage,
  PdfiumPage,
} from "@editor/services/pdfiumDocBuilder";
import type { TFunction } from "i18next";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { wrapText } from "@editor/services/reportPdf/reportText";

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

const CONTINUATION_HEADING_HEIGHT = 30;

export const startReportPage = ({
  doc,
  font,
  fontBold,
  marginX,
  marginY,
  contentWidth,
  pageWidth,
  pageHeight,
  title,
  isContinuation,
  t,
}: StartPageParams) => {
  const page = doc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginY;

  if (isContinuation) {
    const suffix = ` - ${t("validateSignature.report.continued", "Continued")}`;
    const [name = "", ...rest] = wrapText(
      title,
      fontBold,
      10,
      contentWidth - fontBold.widthOfTextAtSize(`…${suffix}`, 10),
    );
    const heading = `${name}${rest.length > 0 ? "…" : ""}${suffix}`;
    page.drawText(heading, {
      x: marginX,
      y: cursorY - 10,
      size: 10,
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
 * The signature report's pages, shared by every file in it. A block asks for its height with
 * `ensureSpace` before drawing at `cursorY`, and moves to a new page if it would reach below
 * `bottomY`. Pages that carry on with a file open with that file's name.
 */
export class ReportPager {
  page: PdfiumPage;
  cursorY: number;
  /** The file whose content is being drawn, named at the top of its continuation pages. */
  title = "";
  readonly bottomY: number;
  private readonly params: Omit<StartPageParams, "isContinuation" | "title">;

  constructor(
    params: Omit<StartPageParams, "isContinuation" | "title">,
    bottomY: number,
  ) {
    this.params = params;
    this.bottomY = bottomY;
    ({ page: this.page, cursorY: this.cursorY } = this.start(false));
  }

  /** Height a continuation page holds; a taller block must be split or cut to fit. */
  get maxBlockHeight(): number {
    const { pageHeight, marginY } = this.params;
    return pageHeight - marginY - CONTINUATION_HEADING_HEIGHT - this.bottomY;
  }

  /** Starts a page; `isContinuation` heads it with the current file's name. */
  newPage(isContinuation = true): void {
    ({ page: this.page, cursorY: this.cursorY } = this.start(isContinuation));
  }

  ensureSpace(height: number, isContinuation = true): void {
    if (this.cursorY - height < this.bottomY) this.newPage(isContinuation);
  }

  private start(isContinuation: boolean) {
    return startReportPage({
      ...this.params,
      title: this.title,
      isContinuation,
    });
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
