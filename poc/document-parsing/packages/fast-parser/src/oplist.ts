// One pass over a page's operator list: rules, filled rects, images and drawn text runs.
import { IDENTITY, apply, intersect, multiply, rectFromPoints, type Matrix, type Rect } from './geometry.js';

export interface Edge {
  orient: 'h' | 'v';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FilledRect {
  rect: Rect;
  color: string | null;
}

export interface TextRun {
  text: string;
  rect: Rect;
  size: number;
  mode: number;
  color: string | null;
}

export interface OpScan {
  edges: Edge[];
  filled: FilledRect[];
  images: Rect[];
  runs: TextRun[];
  glyphs: number;
  unmappedGlyphs: number;
  /** Small squares and short wide boxes that look like checkboxes or input fields. */
  formBoxes: number;
}

interface GState {
  ctm: Matrix;
  fill: string | null;
  mode: number;
  font: string;
  size: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
}

interface Glyph {
  unicode?: string;
  width?: number;
  isSpace?: boolean;
}

const PATH = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 };
const THIN = 2.5;

const isNumList = (v: unknown): v is ArrayLike<number> => Array.isArray(v) || ArrayBuffer.isView(v);

function opNames(OPS: Record<string, number>): Map<number, string> {
  const m = new Map<number, string>();
  for (const [k, v] of Object.entries(OPS)) m.set(v, k);
  return m;
}

/** Splits pdf.js DrawOPS path data into subpaths of points (user space). */
function subpaths(data: ArrayLike<number> | null | undefined): Array<{ pts: Array<[number, number]>; closed: boolean; curved: boolean }> {
  const out: Array<{ pts: Array<[number, number]>; closed: boolean; curved: boolean }> = [];
  if (!data) return out;
  let cur: { pts: Array<[number, number]>; closed: boolean; curved: boolean } | null = null;
  for (let i = 0; i < data.length; ) {
    const op = data[i++];
    if (op === PATH.moveTo) {
      cur = { pts: [[data[i++], data[i++]]], closed: false, curved: false };
      out.push(cur);
    } else if (op === PATH.lineTo) {
      if (!cur) {
        cur = { pts: [], closed: false, curved: false };
        out.push(cur);
      }
      cur.pts.push([data[i++], data[i++]]);
    } else if (op === PATH.curveTo) {
      if (cur) cur.curved = true;
      cur?.pts.push([data[i + 4], data[i + 5]]);
      i += 6;
    } else if (op === PATH.quadraticCurveTo) {
      if (cur) cur.curved = true;
      cur?.pts.push([data[i + 2], data[i + 3]]);
      i += 4;
    } else if (op === PATH.closePath) {
      if (cur) cur.closed = true;
    } else {
      break;
    }
  }
  return out;
}

function axisRect(pts: Array<[number, number]>): Rect | null {
  const uniq = pts.filter((p, i) => i === 0 || Math.abs(p[0] - pts[i - 1][0]) > 0.01 || Math.abs(p[1] - pts[i - 1][1]) > 0.01);
  if (uniq.length === 5 && Math.abs(uniq[0][0] - uniq[4][0]) < 0.5 && Math.abs(uniq[0][1] - uniq[4][1]) < 0.5) uniq.pop();
  if (uniq.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = uniq[i];
    const b = uniq[(i + 1) % 4];
    if (Math.abs(a[0] - b[0]) > 0.5 && Math.abs(a[1] - b[1]) > 0.5) return null;
  }
  return rectFromPoints(uniq);
}

function rectEdges(r: Rect): Edge[] {
  return [
    { orient: 'h', x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y0 },
    { orient: 'h', x0: r.x0, y0: r.y1, x1: r.x1, y1: r.y1 },
    { orient: 'v', x0: r.x0, y0: r.y0, x1: r.x0, y1: r.y1 },
    { orient: 'v', x0: r.x1, y0: r.y0, x1: r.x1, y1: r.y1 },
  ];
}

/** A thin rect is a rule: it becomes one edge along its long side. */
function thinRectEdge(r: Rect): Edge | null {
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  if (h <= THIN && w > h) return { orient: 'h', x0: r.x0, y0: (r.y0 + r.y1) / 2, x1: r.x1, y1: (r.y0 + r.y1) / 2 };
  if (w <= THIN && h > w) return { orient: 'v', x0: (r.x0 + r.x1) / 2, y0: r.y0, x1: (r.x0 + r.x1) / 2, y1: r.y1 };
  return null;
}

export function isWhite(color: string | null): boolean {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return false;
  const v = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return v.every((c) => c >= 245);
}

const STROKE_OPS = new Set(['stroke', 'closeStroke', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke']);
const FILL_OPS = new Set(['fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke']);
const IMAGE_OPS = new Set([
  'paintImageXObject',
  'paintInlineImageXObject',
  'paintImageMaskXObject',
  'paintImageXObjectRepeat',
  'paintInlineImageXObjectGroup',
  'paintImageMaskXObjectGroup',
  'paintSolidColorImageMask',
]);
const TEXT_OPS = new Set(['showText', 'showSpacedText', 'nextLineShowText', 'nextLineSetSpacingShowText']);

export function scanOperators(
  opList: { fnArray: number[]; argsArray: unknown[][] },
  OPS: Record<string, number>,
  view: Matrix,
  page: Rect,
): OpScan {
  const names = opNames(OPS);
  const out: OpScan = { edges: [], filled: [], images: [], runs: [], glyphs: 0, unmappedGlyphs: 0, formBoxes: 0 };
  const pageArea = (page.x1 - page.x0) * (page.y1 - page.y0);
  let gs: GState = { ctm: IDENTITY, fill: '#000000', mode: 0, font: '', size: 0, charSpacing: 0, wordSpacing: 0, hScale: 1, leading: 0, rise: 0 };
  const stack: GState[] = [];
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  const toView = (m: Matrix, x: number, y: number) => apply(view, ...apply(m, x, y));

  const moveText = (tx: number, ty: number) => {
    tlm = multiply(tlm, [1, 0, 0, 1, tx, ty]);
    tm = tlm;
  };

  const showText = (glyphs: unknown[]) => {
    const start = tm;
    let adv = 0;
    let text = '';
    for (const g of glyphs) {
      if (typeof g === 'number') {
        adv += (-g * gs.size) / 1000 * gs.hScale;
        continue;
      }
      if (!g || typeof g !== 'object') continue;
      const glyph = g as Glyph;
      const uni = glyph.unicode ?? '';
      if (!glyph.isSpace && uni.trim() !== '') out.glyphs++;
      if (!glyph.isSpace && (uni === '' || uni === '\uFFFD' || /[\uE000-\uF8FF]/.test(uni))) out.unmappedGlyphs++;
      text += uni;
      adv += (((glyph.width ?? 0) * gs.size) / 1000 + gs.charSpacing + (glyph.isSpace ? gs.wordSpacing : 0)) * gs.hScale;
    }
    tm = multiply(tm, [1, 0, 0, 1, adv, 0]);
    if (text.trim() === '') return;
    const m = multiply(gs.ctm, start);
    const lo = gs.rise - 0.2 * gs.size;
    const hi = gs.rise + 0.8 * gs.size;
    const rect = rectFromPoints([toView(m, 0, lo), toView(m, adv || 0.01, lo), toView(m, 0, hi), toView(m, adv || 0.01, hi)]);
    const [vx, vy] = [m[2] * gs.size, m[3] * gs.size];
    out.runs.push({ text, rect, size: Math.hypot(vx, vy), mode: gs.mode, color: gs.fill });
  };

  const addPath = (paintOp: number, data: ArrayLike<number> | null | undefined) => {
    const name = names.get(paintOp) ?? '';
    const stroked = STROKE_OPS.has(name);
    const filled = FILL_OPS.has(name);
    if (!stroked && !filled) return;
    for (const sp of subpaths(data)) {
      const pts = sp.pts.map(([x, y]) => toView(gs.ctm, x, y));
      if (pts.length < 2) continue;
      const rect = sp.curved ? null : axisRect(pts);
      if (rect) {
        const thin = thinRectEdge(rect);
        if (thin) {
          out.edges.push(thin);
          continue;
        }
        const big = (rect.x1 - rect.x0) * (rect.y1 - rect.y0) > pageArea * 0.5;
        const [w, h] = [rect.x1 - rect.x0, rect.y1 - rect.y0];
        if ((w >= 5 && w <= 24 && Math.abs(w - h) < 3) || (h >= 10 && h <= 30 && w > 4 * h)) out.formBoxes++;
        if (filled) out.filled.push({ rect, color: gs.fill });
        if ((stroked || (filled && !isWhite(gs.fill))) && !big) out.edges.push(...rectEdges(rect));
        continue;
      }
      // Rounded or irregular fills still hide or back text, so keep their bounds as backgrounds.
      if (filled && pts.length >= 3) out.filled.push({ rect: rectFromPoints(pts), color: gs.fill });
      if (!stroked || sp.curved) continue;
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        if (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[0] - b[0]) > 1) {
          out.edges.push({ orient: 'h', x0: Math.min(a[0], b[0]), y0: a[1], x1: Math.max(a[0], b[0]), y1: a[1] });
        } else if (Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) > 1) {
          out.edges.push({ orient: 'v', x0: a[0], y0: Math.min(a[1], b[1]), x1: a[0], y1: Math.max(a[1], b[1]) });
        }
      }
    }
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const name = names.get(opList.fnArray[i]);
    const args = (opList.argsArray[i] ?? []) as unknown[];
    switch (name) {
      case 'save':
        stack.push({ ...gs });
        break;
      case 'restore':
        gs = stack.pop() ?? gs;
        break;
      case 'transform':
        gs.ctm = multiply(gs.ctm, Array.from(args as number[]));
        break;
      case 'paintFormXObjectBegin':
        stack.push({ ...gs });
        if (isNumList(args[0])) gs.ctm = multiply(gs.ctm, Array.from(args[0]));
        break;
      case 'beginGroup': {
        stack.push({ ...gs });
        const matrix = (args[0] as { matrix?: number[] } | undefined)?.matrix;
        if (matrix) gs.ctm = multiply(gs.ctm, matrix);
        break;
      }
      case 'paintFormXObjectEnd':
      case 'endGroup':
        gs = stack.pop() ?? gs;
        break;
      case 'setFillRGBColor':
        gs.fill = typeof args[0] === 'string' ? args[0] : null;
        break;
      case 'setFillGray':
      case 'setFillCMYKColor':
      case 'setFillColorN':
      case 'setFillColor':
        gs.fill = null;
        break;
      case 'setTextRenderingMode':
        gs.mode = Number(args[0]) || 0;
        break;
      case 'setFont':
        gs.font = String(args[0]);
        gs.size = Number(args[1]) || 0;
        break;
      case 'setCharSpacing':
        gs.charSpacing = Number(args[0]) || 0;
        break;
      case 'setWordSpacing':
        gs.wordSpacing = Number(args[0]) || 0;
        break;
      case 'setHScale':
        gs.hScale = (Number(args[0]) || 100) / 100;
        break;
      case 'setLeading':
        gs.leading = Number(args[0]) || 0;
        break;
      case 'setTextRise':
        gs.rise = Number(args[0]) || 0;
        break;
      case 'beginText':
        tm = IDENTITY;
        tlm = IDENTITY;
        break;
      case 'setTextMatrix': {
        const m = (isNumList(args[0]) ? Array.from(args[0]) : args) as number[];
        tm = [m[0], m[1], m[2], m[3], m[4], m[5]];
        tlm = tm;
        break;
      }
      case 'moveText':
        moveText(Number(args[0]), Number(args[1]));
        break;
      case 'setLeadingMoveText':
        gs.leading = -Number(args[1]);
        moveText(Number(args[0]), Number(args[1]));
        break;
      case 'nextLine':
        moveText(0, -gs.leading);
        break;
      case 'constructPath':
        addPath(args[0] as number, (args[1] as Array<ArrayLike<number> | null> | undefined)?.[0]);
        break;
      default:
        if (name && TEXT_OPS.has(name)) {
          if (name !== 'showText' && name !== 'showSpacedText') moveText(0, -gs.leading);
          const glyphs = [...args].reverse().find((a) => Array.isArray(a)) as unknown[] | undefined;
          if (glyphs) showText(glyphs);
        } else if (name && IMAGE_OPS.has(name)) {
          const r = rectFromPoints([toView(gs.ctm, 0, 0), toView(gs.ctm, 1, 0), toView(gs.ctm, 0, 1), toView(gs.ctm, 1, 1)]);
          const clipped = intersect(r, page);
          if (clipped) out.images.push(clipped);
        }
    }
  }
  return out;
}
