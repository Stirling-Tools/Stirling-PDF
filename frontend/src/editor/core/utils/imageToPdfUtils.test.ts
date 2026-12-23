import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  getPdfiumModule,
  type ExtendedPdfiumRuntime,
} from "@editor/services/pdfiumService";
import { convertImageToPdf } from "@editor/utils/imageToPdfUtils";

// 16x8 JPEG, stored quadrants: red | green over blue | yellow.
const QUADRANT_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/2wBDAQICAgICAgUDAwUKBwYHCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgr/wAARCAAIABADAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD80f8Ahqr/AKkP/wAqn/2qv6o/4pl/9VX/AOWP/wB+H9qf8VDP+qZ/8vf/AL0P6Hv+Hdf/AFWH/wAt/wD+6K/5r/8AiKH/AFCf+VP/ALQ/x/8A+JF/+qh/8tP/AL5P/9k=",
  ),
  (c) => c.charCodeAt(0),
);

const R = "red";
const G = "green";
const B = "blue";
const Y = "yellow";

// Corners as shown, [top-left, top-right, bottom-left, bottom-right], per the
// EXIF orientation spec applied to the stored quadrants.
const SHOWN_CORNERS: Record<number, string[]> = {
  1: [R, G, B, Y],
  2: [G, R, Y, B],
  3: [Y, B, G, R],
  4: [B, Y, R, G],
  5: [R, B, G, Y],
  6: [B, R, Y, G],
  7: [Y, G, B, R],
  8: [G, Y, R, B],
};

/** Insert an APP1 EXIF segment carrying only an Orientation tag after SOI. */
function withExifOrientation(
  jpeg: Uint8Array,
  orientation: number,
): Uint8Array {
  const header = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]; // "II*", IFD at 8
  const entry = [0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00]; // 0x0112 SHORT x1
  const tiff = [
    ...header,
    ...[0x01, 0x00], // one entry
    ...entry,
    ...[orientation, 0x00, 0x00, 0x00],
    ...[0x00, 0x00, 0x00, 0x00], // no next IFD
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff]; // "Exif\0\0"
  const size = payload.length + 2;
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe1,
    size >> 8,
    size & 0xff,
    ...payload,
    ...jpeg.subarray(2),
  ]);
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function nameColour(b: number, g: number, r: number): string {
  const hi = (v: number) => v > 160;
  if (hi(r) && hi(g) && !hi(b)) return Y;
  if (hi(r)) return R;
  if (hi(g)) return G;
  if (hi(b)) return B;
  return `rgb(${r},${g},${b})`;
}

interface RenderedPage {
  width: number;
  height: number;
  corners: string[];
}

/** Render the first page at 1px per point and name the colour near each corner. */
function renderFirstPage(
  m: WrappedPdfiumModule,
  pdfBytes: Uint8Array,
): RenderedPage {
  const heap = (m.pdfium as typeof m.pdfium & ExtendedPdfiumRuntime).HEAPU8;
  const dataPtr = m.pdfium.wasmExports.malloc(pdfBytes.length);
  heap.set(pdfBytes, dataPtr);
  const doc = m.FPDF_LoadMemDocument(dataPtr, pdfBytes.length, "");
  try {
    const page = m.FPDF_LoadPage(doc, 0);
    const width = m.FPDF_GetPageWidthF(page);
    const height = m.FPDF_GetPageHeightF(page);
    const w = Math.round(width);
    const h = Math.round(height);
    const bitmap = m.FPDFBitmap_Create(w, h, 0);
    m.FPDFBitmap_FillRect(bitmap, 0, 0, w, h, 0xffffffff);
    m.FPDF_RenderPageBitmap(bitmap, page, 0, 0, w, h, 0, 0);
    const buf = m.FPDFBitmap_GetBuffer(bitmap);
    const stride = m.FPDFBitmap_GetStride(bitmap);
    const at = (x: number, y: number) => {
      const p = buf + y * stride + x * 4;
      const px = (m.pdfium as typeof m.pdfium & ExtendedPdfiumRuntime).HEAPU8;
      return nameColour(px[p], px[p + 1], px[p + 2]);
    };
    const qx = [Math.floor(w / 4), Math.floor((3 * w) / 4)];
    const qy = [Math.floor(h / 4), Math.floor((3 * h) / 4)];
    const corners = [
      at(qx[0], qy[0]),
      at(qx[1], qy[0]),
      at(qx[0], qy[1]),
      at(qx[1], qy[1]),
    ];
    m.FPDFBitmap_Destroy(bitmap);
    m.FPDF_ClosePage(page);
    return { width, height, corners };
  } finally {
    m.FPDF_CloseDocument(doc);
    m.pdfium.wasmExports.free(dataPtr);
  }
}

async function toBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

const latin1 = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Promise.resolve(
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
      ),
    ),
  );
  await getPdfiumModule();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("convertImageToPdf with a JPEG", () => {
  it("embeds the original JPEG bytes without decoding them", async () => {
    const pdf = await toBytes(
      await convertImageToPdf(
        new File([QUADRANT_JPEG], "photo.jpg", { type: "image/jpeg" }),
        { pageFormat: "keep" },
      ),
    );

    expect(latin1(pdf)).toContain("/DCTDecode");
    expect(indexOfBytes(pdf, QUADRANT_JPEG)).toBeGreaterThan(0);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "shows EXIF orientation %i upright on a page of the shown size",
    async (orientation) => {
      const jpeg = withExifOrientation(QUADRANT_JPEG, orientation);
      const pdf = await toBytes(
        await convertImageToPdf(new File([jpeg as BlobPart], "photo.jpg"), {
          pageFormat: "keep",
        }),
      );

      expect(indexOfBytes(pdf, jpeg)).toBeGreaterThan(0);
      const page = renderFirstPage(await getPdfiumModule(), pdf);
      const swapsAxes = orientation >= 5;
      expect([page.width, page.height]).toEqual(swapsAxes ? [8, 16] : [16, 8]);
      expect(page.corners).toEqual(SHOWN_CORNERS[orientation]);
    },
  );

  it("fits a rotated JPEG onto a paper size by its shown aspect", async () => {
    const pdf = await toBytes(
      await convertImageToPdf(
        new File(
          [withExifOrientation(QUADRANT_JPEG, 6) as BlobPart],
          "photo.jpg",
        ),
        { pageFormat: "A4" },
      ),
    );

    const page = renderFirstPage(await getPdfiumModule(), pdf);
    expect(page.width).toBeCloseTo(595.276, 2);
    expect(page.height).toBeCloseTo(841.89, 2);
    expect(page.corners).toEqual(SHOWN_CORNERS[6]);
  });
});

describe("convertImageToPdf with a decoded image", () => {
  function stubDecode(width: number, height: number) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba.set([30, 120, 220, 255], i);
    }
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width, height, close })),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return {
            drawImage: () => undefined,
            getImageData: () => ({ data: rgba }),
          };
        }
      },
    );
    return { close };
  }

  it("stores the pixels Flate-compressed rather than raw", async () => {
    const { close } = stubDecode(256, 128);
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const pdf = await toBytes(
      await convertImageToPdf(new File([png], "scan.png"), {
        pageFormat: "keep",
      }),
    );

    const text = latin1(pdf);
    expect(text).toMatch(/\/Subtype\s*\/Image/);
    expect(text).toContain("/FlateDecode");
    expect(text).not.toContain("/DCTDecode");
    expect(pdf.length).toBeLessThan(256 * 128 * 3);
    expect(close).toHaveBeenCalledOnce();

    const page = renderFirstPage(await getPdfiumModule(), pdf);
    expect([page.width, page.height]).toEqual([256, 128]);
    expect(page.corners).toEqual([B, B, B, B]);
  });

  it("decodes a JPEG that PDFium cannot embed", async () => {
    stubDecode(4, 4);
    const broken = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]);
    const pdf = await toBytes(
      await convertImageToPdf(new File([broken], "broken.jpg"), {
        pageFormat: "keep",
      }),
    );

    expect(latin1(pdf)).not.toContain("/DCTDecode");
    const page = renderFirstPage(await getPdfiumModule(), pdf);
    expect([page.width, page.height]).toEqual([4, 4]);
  });
});
