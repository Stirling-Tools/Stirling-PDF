import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// oxlint-disable-next-line no-restricted-imports -- scripts have no alias for this local patch
import { patchEmbedpdfEngines } from "./embedpdfEnginesPatch.mts";

const enginesDist = new URL(
  "../node_modules/@embedpdf/engines/dist/",
  import.meta.url,
);

const patch = (relativePath: string) => {
  const file = fileURLToPath(new URL(relativePath, enginesDist));
  return patchEmbedpdfEngines(readFileSync(file, "utf8"), file);
};

describe("embedpdfEnginesPatch raster transfer", () => {
  it("transfers the page raster out of the PDFium worker", () => {
    const worker = patch("lib/pdfium/web/worker-engine.js");
    expect(worker).not.toBeNull();
    expect(worker).toContain("self.postMessage(response, transfer)");
    expect(worker).toContain(
      "pixels instanceof Uint8ClampedArray && pixels.buffer instanceof ArrayBuffer",
    );
  });

  it("hands the pixels back when the encoder worker fails", () => {
    const worker = patch("lib/pdfium/web/worker-engine.js");
    expect(worker).toContain("imageData: request.data.imageData");
    expect(worker).toContain(
      "self.postMessage(response, [request.data.imageData.data.buffer])",
    );
    expect(worker).toContain(
      "Object.assign(new Error(errorData.message), { imageData: errorData.imageData })",
    );
    expect(worker).toContain(
      "const imgData = new ImageData(data, width, height)",
    );
  });

  it("passes the received pixels through PdfEngine without copying", () => {
    const engine = patch("pdf-engine-D9v0RfKe.js");
    expect(engine).not.toBeNull();
    expect(engine).toContain("data: rawImageData.data");
    expect(
      engine?.match(/data: new Uint8ClampedArray\(rawImageData\.data\)/g),
    ).toHaveLength(1);
  });

  it("passes the pixels to the encoder pool without copying", () => {
    const converter = patch("browser-BKLM0ThC.js");
    expect(converter).not.toBeNull();
    expect(converter).toContain("data: pdfImage.data");
    expect(
      converter?.match(/new Uint8ClampedArray\(pdfImage\.data\)/g),
    ).toHaveLength(1);
    // Failed encode: use returned pixels, or the originals if none transferred.
    expect(converter).toContain(
      "const returned = error?.imageData ?? (pdfImage.data.byteLength > 0 ? pdfImage : void 0)",
    );
    expect(converter).toContain("if (!returned) throw error;");
    expect(converter).toContain(
      "browserImageDataToBlobConverter(() => returned, imageType, quality)",
    );
  });

  it("leaves an unrelated engines file alone", () => {
    expect(patch("index.js")).toBeNull();
  });
});

describe("embedpdfEnginesPatch encoder canvas", () => {
  /** The encoder worker's script, embedded in the engine entry as a template literal. */
  const encoderWorkerSource = (workerJs: string): string => {
    const marker = workerJs.indexOf("new Blob([`function rgbaToBmpBlob");
    const open = marker === -1 ? -1 : workerJs.indexOf("`", marker);
    const close = workerJs.indexOf(
      '`], { type: "application/javascript" })',
      open + 1,
    );
    if (open === -1 || close === -1) {
      throw new Error("encoder worker source not found");
    }
    return workerJs.slice(open + 1, close);
  };

  const flush = async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  };

  it("reuses one OffscreenCanvas per worker and runs one encode at a time", async () => {
    const worker = patch("lib/pdfium/web/worker-engine.js");
    expect(worker).not.toBeNull();
    const source = encoderWorkerSource(worker!);
    expect(source).toContain("__stirlingEncodeCanvas");
    expect(source).toContain("__stirlingEncodeSerial");

    let canvases = 0;
    let active = 0;
    let maxActive = 0;
    const pending: Array<() => void> = [];
    class FakeImageData {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    }
    class FakeOffscreenCanvas {
      putCalls = 0;
      constructor(
        public width: number,
        public height: number,
      ) {
        canvases += 1;
      }
      getContext() {
        return {
          putImageData: () => {
            this.putCalls += 1;
          },
        };
      }
      convertToBlob(options: { type: string }) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        return new Promise((resolve) => {
          pending.push(() => {
            active -= 1;
            resolve({ type: options.type });
          });
        });
      }
    }

    const posted: Array<{ id: string; type: string; data?: unknown }> = [];
    const workerSelf: {
      postMessage: (message: (typeof posted)[number]) => void;
      onmessage?: (event: { data: unknown }) => Promise<void>;
    } = {
      postMessage: (message) => posted.push(message),
    };
    new Function("self", "OffscreenCanvas", "ImageData", source)(
      workerSelf,
      FakeOffscreenCanvas,
      FakeImageData,
    );

    const encode = (id: string, width: number, height: number, type: string) =>
      workerSelf.onmessage!({
        data: {
          type: "encode",
          data: {
            imageData: {
              data: new Uint8ClampedArray(width * height * 4),
              width,
              height,
            },
            imageType: type,
            quality: 0.9,
          },
          id,
        },
      });

    const first = encode("one", 4, 4, "image/png");
    const second = encode("two", 6, 3, "image/jpeg");
    await flush();
    expect(canvases).toBe(1);
    // The second encode waits: the shared canvas must not be overwritten
    // while the first convertToBlob is still in flight.
    expect(pending).toHaveLength(1);

    pending.shift()!();
    await flush();
    expect(canvases).toBe(1);
    expect(pending).toHaveLength(1);

    pending.shift()!();
    await Promise.all([first, second]);
    expect(posted.map((response) => response.id)).toEqual(["one", "two"]);
    expect(posted.map((response) => response.type)).toEqual([
      "result",
      "result",
    ]);
    expect(maxActive).toBe(1);
  });
});
