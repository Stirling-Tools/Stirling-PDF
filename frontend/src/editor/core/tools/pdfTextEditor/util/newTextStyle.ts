import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { isScanRun } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import {
  familyOf,
  isDocumentFontId,
} from "@editor/tools/pdfTextEditor/util/fontFamily";

/**
 * The style a new text box starts in. `family` is in the form the font picker
 * passes to `changeFontFamily`: a `pdf:` font id for a font of the document,
 * otherwise a plain family name. `size` is the on-page size in points.
 */
export interface NewTextStyle {
  family: string;
  size: number;
}

export const FALLBACK_NEW_TEXT_STYLE: NewTextStyle = {
  family: "Helvetica",
  size: 12,
};

// Held per document rather than in storage: a pdf: font id is only valid in
// the document that carries it, and another document should start from its
// own text.
const picked = new WeakMap<EditorDocument, Partial<NewTextStyle>>();

export function rememberNewTextFamily(
  doc: EditorDocument | null,
  family: string,
): void {
  if (!doc) return;
  picked.set(doc, { ...picked.get(doc), family });
}

export function rememberNewTextSize(
  doc: EditorDocument | null,
  size: number,
): void {
  if (!doc || !(size > 0)) return;
  picked.set(doc, { ...picked.get(doc), size });
}

function pickerFamily(fontId: string): string {
  return isDocumentFontId(fontId) ? fontId : familyOf(fontId);
}

/** The font and size that draw the most characters on the page, or null for a page with no editable text. */
export function bodyTextStyle(page: Page): NewTextStyle | null {
  const tally = new Map<string, NewTextStyle & { chars: number }>();
  let body: (NewTextStyle & { chars: number }) | null = null;
  for (const run of page.runs) {
    if (isScanRun(run) || !(run.fontSize > 0)) continue;
    const chars = run.text.trim().length;
    if (chars === 0) continue;
    const size = Math.round(run.fontSize * 2) / 2;
    const key = `${run.fontId}\u0000${size}`;
    const entry = tally.get(key) ?? {
      family: pickerFamily(run.fontId),
      size,
      chars: 0,
    };
    entry.chars += chars;
    tally.set(key, entry);
    if (!body || entry.chars > body.chars) body = entry;
  }
  return body ? { family: body.family, size: body.size } : null;
}

/** What the user last picked in this document, filled in from the page's own text, then the fallback. */
export function newTextStyle(doc: EditorDocument, page: Page): NewTextStyle {
  const base = bodyTextStyle(page) ?? FALLBACK_NEW_TEXT_STYLE;
  const { family, size } = picked.get(doc) ?? {};
  // A document font's handle is only valid while some object draws with it,
  // so a picked one is reused only on a page that still does.
  const familyUsable =
    family !== undefined &&
    (!isDocumentFontId(family) ||
      page.runs.some((run) => run.fontId === family));
  return {
    family: familyUsable ? family : base.family,
    size: size ?? base.size,
  };
}
