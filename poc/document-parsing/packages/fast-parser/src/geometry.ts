// Matrix and rectangle helpers. Internal rects are in view space: points, top-left origin.
import type { Box } from './types.js';

export type Matrix = [number, number, number, number, number, number];

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m1: readonly number[], m2: readonly number[]): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function apply(m: readonly number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function rectFromPoints(points: Array<[number, number]>): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** Transforms an axis-aligned rect through a matrix and returns its bounding rect. */
export function transformRect(m: readonly number[], r: Rect): Rect {
  return rectFromPoints([
    apply(m, r.x0, r.y0),
    apply(m, r.x1, r.y0),
    apply(m, r.x0, r.y1),
    apply(m, r.x1, r.y1),
  ]);
}

export function union(a: Rect, b: Rect): Rect {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

export function unionAll(rects: Rect[]): Rect {
  return rects.reduce((acc, r) => union(acc, r));
}

export function width(r: Rect): number {
  return r.x1 - r.x0;
}

export function height(r: Rect): number {
  return r.y1 - r.y0;
}

export function area(r: Rect): number {
  return Math.max(0, width(r)) * Math.max(0, height(r));
}

export function intersect(a: Rect, b: Rect): Rect | null {
  const r = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
  return r.x1 > r.x0 && r.y1 > r.y0 ? r : null;
}

export function contains(outer: Rect, x: number, y: number, tol = 0): boolean {
  return x >= outer.x0 - tol && x <= outer.x1 + tol && y >= outer.y0 - tol && y <= outer.y1 + tol;
}

export function center(r: Rect): [number, number] {
  return [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number) => Math.round(v * 10000) / 10000;

/** Converts a view-space rect to a 0-1 box, clamped to the page. */
export function toBox(r: Rect, pageWidth: number, pageHeight: number): Box {
  const left = clamp01(r.x0 / pageWidth);
  const top = clamp01(r.y0 / pageHeight);
  const right = clamp01(r.x1 / pageWidth);
  const bottom = clamp01(r.y1 / pageHeight);
  return { left: round(left), top: round(top), width: round(Math.max(0, right - left)), height: round(Math.max(0, bottom - top)) };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
