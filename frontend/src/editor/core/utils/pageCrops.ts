/**
 * Geometry for auto crop. Page analysis works in "view space": the page as
 * pdf.js displays it, in PDF points, origin top-left, rotation applied. A
 * crop box is set in PDF user space: origin bottom-left of the unrotated
 * page, offset by the page's view box.
 */

/** A rectangle in view space: PDF points, origin at the displayed page's top-left. */
export interface ViewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle in PDF user space: points, origin at the bottom-left. */
export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What view-space conversion needs to know about one page. */
export interface PageGeometry {
  /** pdf.js `page.view`: [x0, y0, x1, y1] of the unrotated page in user space. */
  view: readonly [number, number, number, number];
  /** Clockwise rotation in degrees: 0, 90, 180 or 270. */
  rotate: number;
}

function normaliseRotation(rotate: number): 0 | 90 | 180 | 270 {
  const r = (((Math.round(rotate / 90) * 90) % 360) + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}

function viewPointToPdf(
  geometry: PageGeometry,
  dx: number,
  dy: number,
): { x: number; y: number } {
  const [x0, y0, x1, y1] = geometry.view;
  switch (normaliseRotation(geometry.rotate)) {
    case 90:
      return { x: x0 + dy, y: y0 + dx };
    case 180:
      return { x: x1 - dx, y: y0 + dy };
    case 270:
      return { x: x1 - dy, y: y1 - dx };
    default:
      return { x: x0 + dx, y: y1 - dy };
  }
}

function boundingRect(
  a: { x: number; y: number },
  b: { x: number; y: number },
): ViewRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function viewRectToPdfBox(
  rect: ViewRect,
  geometry: PageGeometry,
): PdfBox {
  return boundingRect(
    viewPointToPdf(geometry, rect.x, rect.y),
    viewPointToPdf(geometry, rect.x + rect.width, rect.y + rect.height),
  );
}
