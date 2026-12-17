// Shared intermediate shapes passed between layout stages.
import type { Rect } from './geometry.js';
import type { Word } from './text.js';

export interface Line {
  words: Word[];
  rect: Rect;
  text: string;
  size: number;
  bold: boolean;
  baseline: number;
  upright: boolean;
  /** Width of the column this line sits in (full text width if it spans a gutter). */
  colWidth: number;
}

export interface TableCellGeom {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  rect: Rect;
  text: string;
  header: boolean;
}

export interface TableGeom {
  rect: Rect;
  rows: number;
  cols: number;
  cells: TableCellGeom[];
  ruled: boolean;
}

export interface Gutter {
  x0: number;
  x1: number;
  /** Set when the gutter holds only within one vertical block of the page. */
  y0?: number;
  y1?: number;
}
