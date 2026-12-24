import { PdfiumFont, PdfiumPage } from "@editor/services/pdfiumDocBuilder";
import { wrapText } from "@editor/services/reportPdf/reportText";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";

export interface Field {
  label: string;
  value: string;
  /** Second line under the value, smaller, in `noteColor` or muted. */
  note?: string;
  noteColor?: (typeof colorPalette)["textMuted"];
}

interface Cell {
  x: number;
  labelWidth: number;
  labelLines: string[];
  valueLines: string[];
  noteLines: string[];
  noteColor: (typeof colorPalette)["textMuted"];
}

/** One line of the report: a field, or two short ones side by side. Measured, not yet drawn. */
export interface RowLayout {
  cells: Cell[];
  height: number;
}

const FONT_SIZE = 9.5;
const LINE_HEIGHT = FONT_SIZE * 1.3;
const NOTE_SIZE = 8.5;
const NOTE_LINE_HEIGHT = NOTE_SIZE * 1.3;
const PADDING_Y = 4;
const LABEL_GAP = 10;
const ELLIPSIS = "…";

/** Cuts `lines` to `maxLines`, ending the last kept line with an ellipsis that fits `width`. */
const truncateLines = (
  lines: string[],
  maxLines: number,
  font: PdfiumFont,
  width: number,
): string[] => {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = Array.from(kept[maxLines - 1]);
  while (
    last.length > 0 &&
    font.widthOfTextAtSize(last.join("") + ELLIPSIS, FONT_SIZE) > width
  ) {
    last.pop();
  }
  kept[maxLines - 1] = last.join("") + ELLIPSIS;
  return kept;
};

/**
 * Lays one or two fields out as a row across `width`. A value too long for `maxHeight` is cut short
 * with an ellipsis, so a row always fits on one page.
 */
export const layoutRow = (
  fields: Field[],
  font: PdfiumFont,
  x: number,
  width: number,
  labelWidth: number,
  columnGap: number,
  maxHeight: number,
): RowLayout => {
  const cellWidth =
    (width - columnGap * (fields.length - 1)) / Math.max(1, fields.length);
  const cells = fields.map((field, index): Cell => {
    const valueWidth = cellWidth - labelWidth - LABEL_GAP;
    const noteLines = field.note
      ? wrapText(field.note, font, NOTE_SIZE, valueWidth)
      : [];
    const maxLines = Math.max(
      1,
      Math.floor(
        (maxHeight - PADDING_Y * 2 - noteLines.length * NOTE_LINE_HEIGHT) /
          LINE_HEIGHT,
      ),
    );
    return {
      x: x + index * (cellWidth + columnGap),
      labelWidth,
      labelLines: wrapText(field.label, font, FONT_SIZE, labelWidth),
      valueLines: truncateLines(
        wrapText(field.value.trim() || "-", font, FONT_SIZE, valueWidth),
        maxLines,
        font,
        valueWidth,
      ),
      noteLines,
      noteColor: field.noteColor ?? colorPalette.textMuted,
    };
  });
  const height =
    PADDING_Y * 2 +
    Math.max(
      ...cells.map((cell) =>
        Math.max(
          cell.labelLines.length * LINE_HEIGHT,
          cell.valueLines.length * LINE_HEIGHT +
            cell.noteLines.length * NOTE_LINE_HEIGHT,
        ),
      ),
    );
  return { cells, height };
};

/** Draws the row with its top at `top`. */
export const drawRow = (
  page: PdfiumPage,
  font: PdfiumFont,
  row: RowLayout,
  top: number,
): void => {
  for (const cell of row.cells) {
    const baseline = top - PADDING_Y - FONT_SIZE;
    cell.labelLines.forEach((line, i) =>
      page.drawText(line, {
        x: cell.x,
        y: baseline - i * LINE_HEIGHT,
        size: FONT_SIZE,
        font,
        color: colorPalette.textMuted,
      }),
    );
    const valueX = cell.x + cell.labelWidth + LABEL_GAP;
    cell.valueLines.forEach((line, i) =>
      page.drawText(line, {
        x: valueX,
        y: baseline - i * LINE_HEIGHT,
        size: FONT_SIZE,
        font,
        color: colorPalette.textPrimary,
      }),
    );
    const notesTop =
      top - PADDING_Y - cell.valueLines.length * LINE_HEIGHT - NOTE_SIZE;
    cell.noteLines.forEach((line, i) =>
      page.drawText(line, {
        x: valueX,
        y: notesTop - i * NOTE_LINE_HEIGHT,
        size: NOTE_SIZE,
        font,
        color: cell.noteColor,
      }),
    );
  }
};
