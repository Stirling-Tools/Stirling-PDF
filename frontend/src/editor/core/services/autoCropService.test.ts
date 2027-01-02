import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { degrees, PDFDocument, PDFName, type PDFPage } from "@cantoo/pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  autoCropPageCrops,
  DEFAULT_AUTO_CROP_OPTIONS,
} from "@editor/services/autoCropService";

// Runs real PDFium on the main thread: jsdom has no workers.

const SIZE = { width: 400, height: 600 };
/** Medium, the default margin. */
const MARGIN = 18;

beforeAll(async () => {
  const wasm = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasm, { headers: { "Content-Type": "application/wasm" } }),
    ),
  );
});

afterAll(() => vi.unstubAllGlobals());

async function pdfOf(
  ...draw: ((page: PDFPage, doc: PDFDocument) => void)[]
): Promise<Blob> {
  const doc = await PDFDocument.create();
  for (const drawPage of draw) {
    drawPage(doc.addPage([SIZE.width, SIZE.height]), doc);
  }
  return new Blob([new Uint8Array(await doc.save())]);
}

/** The crop's edges in points, from the unrotated page's top-left. */
async function cropsOf(
  pdf: Blob,
  furniture: "pin" | "drop" = "pin",
  pages?: number[],
) {
  const crops = await autoCropPageCrops(
    pdf,
    { ...DEFAULT_AUTO_CROP_OPTIONS, furniture },
    pages,
  );
  return new Map(
    [...crops].map(([index, crop]) => [
      index,
      {
        left: crop.x * SIZE.width,
        top: crop.y * SIZE.height,
        right: (crop.x + crop.width) * SIZE.width,
        bottom: (crop.y + crop.height) * SIZE.height,
      },
    ]),
  );
}

function annotate(page: PDFPage, doc: PDFDocument, flags: number): void {
  const annotation = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "FreeText",
      Rect: [100, 100, 300, 140],
      F: flags,
    }),
  );
  page.node.set(PDFName.of("Annots"), doc.context.obj([annotation]));
}

const words = (page: PDFPage) =>
  page.drawText("Some words", { x: 100, y: 400, size: 20 });

describe("autoCropPageCrops", () => {
  it("crops to drawings as well as text, and gives a blank page no crop", async () => {
    const crops = await cropsOf(
      await pdfOf(
        (page) =>
          page.drawRectangle({ x: 100, y: 300, width: 200, height: 100 }),
        () => {},
      ),
    );
    expect([...crops.keys()]).toEqual([0]);
    const crop = crops.get(0)!;
    expect(crop.left).toBeCloseTo(100 - MARGIN, 0);
    expect(crop.top).toBeCloseTo(200 - MARGIN, 0);
    expect(crop.right).toBeCloseTo(300 + MARGIN, 0);
    expect(crop.bottom).toBeCloseTo(300 + MARGIN, 0);
  });

  it.each([90, 180, 270])(
    "crops a page turned %i degrees to the same content",
    async (angle) => {
      const draw = (page: PDFPage) => {
        words(page);
        page.drawText("a second line", { x: 150, y: 250, size: 12 });
      };
      const crops = await cropsOf(
        await pdfOf(draw, (page) => {
          draw(page);
          page.setRotation(degrees(angle));
        }),
      );
      const upright = crops.get(0)!;
      const turned = crops.get(1)!;
      for (const edge of ["left", "top", "right", "bottom"] as const) {
        // Descenders and rendering differ by a few points between the two.
        expect(Math.abs(turned[edge] - upright[edge])).toBeLessThan(6);
      }
    },
  );

  it("measures text set vertically along its own direction", async () => {
    const crops = await cropsOf(
      await pdfOf((page) =>
        page.drawText("Sideways words", {
          x: 200,
          y: 200,
          size: 20,
          rotate: degrees(90),
        }),
      ),
    );
    const crop = crops.get(0)!;
    expect(crop.bottom).toBeCloseTo(400 + MARGIN, 0);
    expect(crop.top).toBeLessThan(400 - 100);
    expect(crop.left).toBeGreaterThan(180 - MARGIN - 1);
    expect(crop.right).toBeLessThan(200 + 6 + MARGIN);
  });

  it("tells running headers and page numbers from the body", async () => {
    const page = (number: number) => (target: PDFPage) => {
      target.drawText("Annual Report", { x: 100, y: 570, size: 10 });
      target.drawText(`Page ${number}`, { x: 180, y: 20, size: 10 });
      target.drawText(`Words only page ${number} has`, {
        x: 100,
        y: 300 + number * 20,
        size: 12,
      });
    };
    const pdf = await pdfOf(page(1), page(2), page(3));
    const pinned = (await cropsOf(pdf, "pin", [1])).get(1)!;
    expect(pinned.top).toBeLessThan(30);
    expect(pinned.bottom).toBeGreaterThan(580);

    // Only page 2 is asked for, and the header is still known by repeating.
    const dropped = await cropsOf(pdf, "drop", [1]);
    expect([...dropped.keys()]).toEqual([1]);
    expect(dropped.get(1)!.top).toBeGreaterThan(200);
    expect(dropped.get(1)!.bottom).toBeLessThan(300);
  });

  it("keeps form fields, which PDFium draws apart from the page", async () => {
    const crops = await cropsOf(
      await pdfOf((page, doc) => {
        words(page);
        const field = doc.getForm().createTextField("name");
        field.addToPage(page, { x: 100, y: 100, width: 200, height: 30 });
      }),
    );
    expect(crops.get(0)!.bottom).toBeGreaterThan(500);
  });

  it("keeps a text annotation stored without an appearance, unless hidden", async () => {
    const PRINT = 4;
    const HIDDEN = 2;
    const crops = await cropsOf(
      await pdfOf(
        (page, doc) => {
          words(page);
          annotate(page, doc, PRINT);
        },
        (page, doc) => {
          words(page);
          annotate(page, doc, HIDDEN);
        },
      ),
    );
    expect(crops.get(0)!.bottom).toBeCloseTo(500 + MARGIN, 0);
    expect(crops.get(1)!.bottom).toBeLessThan(250);
  });

  it("opens a protected PDF only with its password", async () => {
    const locked = new Blob([
      new Uint8Array(
        await readFile(
          path.join(
            import.meta.dirname,
            "../tests/test-fixtures/encrypted-restricted.pdf",
          ),
        ),
      ),
    ]);
    const crop = (password?: string) =>
      autoCropPageCrops(
        locked,
        DEFAULT_AUTO_CROP_OPTIONS,
        undefined,
        undefined,
        password,
      );
    expect((await crop("open-pass")).size).toBeGreaterThan(0);
    await expect(crop()).rejects.toThrow(/password/i);
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      autoCropPageCrops(
        await pdfOf(words),
        DEFAULT_AUTO_CROP_OPTIONS,
        undefined,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
