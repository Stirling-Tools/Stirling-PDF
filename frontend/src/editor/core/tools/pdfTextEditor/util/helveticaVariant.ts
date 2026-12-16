import { documentFontSerif } from "@editor/tools/pdfTextEditor/util/documentFontStyle";
import {
  familyOf,
  isDeviceFontId,
  isSerifFace,
} from "@editor/tools/pdfTextEditor/util/fontFamily";

// Map a source font id to the base-14 family + style that best preserves its
// broad class.
export function helveticaVariantFor(fontId: string): string {
  // A run already carrying an embedded device font keeps it; mapping to
  // base-14 here is what reverted "Segoe UI" to Helvetica on the next edit.
  if (isDeviceFontId(fontId)) return familyOf(fontId);
  const bold = /bold|black|heavy/i.test(fontId);
  const italic = /italic|oblique/i.test(fontId);
  const mono = /mono|courier|consol/i.test(fontId);
  const serif =
    !mono && isSerifFace(fontId, documentFontSerif(fontId), /roman/i);
  if (mono) {
    if (bold && italic) return "Courier-BoldOblique";
    if (bold) return "Courier-Bold";
    if (italic) return "Courier-Oblique";
    return "Courier";
  }
  if (serif) {
    if (bold && italic) return "Times-BoldItalic";
    if (bold) return "Times-Bold";
    if (italic) return "Times-Italic";
    return "Times-Roman";
  }
  if (bold && italic) return "Helvetica-BoldOblique";
  if (bold) return "Helvetica-Bold";
  if (italic) return "Helvetica-Oblique";
  return "Helvetica";
}
