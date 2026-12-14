/// <reference lib="webworker" />

/**
 * Pixel-diff worker: pixelmatch + PNG encoding only. Page rendering happens
 * on the main thread via pdfWorkerManager (services/pixelCompareService.ts),
 * which keeps pdf.js out of this bundle entirely.
 */
import pixelmatch from "pixelmatch";

import type {
  PixelCompareWorkerRequest,
  PixelCompareWorkerResponse,
} from "@editor/types/compare";
import { lossyEncodeOptions } from "@editor/utils/canvasImageEncoding";

declare const self: DedicatedWorkerGlobalScope;

const ENCODE_QUALITY = 0.85;

const imageDataToBlob = async (
  imageData: ImageData,
  canvasContextUnavailable: string,
): Promise<Blob> => {
  const canvas = new OffscreenCanvas(imageData.width, imageData.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error(canvasContextUnavailable);
  ctx.putImageData(imageData, 0, 0);
  return await canvas.convertToBlob(await lossyEncodeOptions(ENCODE_QUALITY));
};

self.addEventListener(
  "message",
  async (event: MessageEvent<PixelCompareWorkerRequest>) => {
    const message = event.data;
    if (!message || message.type !== "pixel-compare-page") return;
    const { payload } = message;
    try {
      const diffImage = new ImageData(payload.width, payload.height);
      const diffCount = pixelmatch(
        payload.baseImageData.data,
        payload.comparisonImageData.data,
        diffImage.data,
        payload.width,
        payload.height,
        {
          threshold: payload.threshold,
          includeAA: true,
          alpha: 0.3,
          diffColor: payload.diffColor,
          ...(payload.diffColorAlt
            ? { diffColorAlt: payload.diffColorAlt }
            : {}),
        },
      );
      const canvasError = payload.errors.canvasContextUnavailable;
      const [baseBlob, comparisonBlob, diffBlob] = await Promise.all([
        imageDataToBlob(payload.baseImageData, canvasError),
        imageDataToBlob(payload.comparisonImageData, canvasError),
        imageDataToBlob(diffImage, canvasError),
      ]);
      const totalPixels = payload.width * payload.height;
      const response: PixelCompareWorkerResponse = {
        type: "page",
        page: {
          pageNumber: payload.pageNumber,
          width: payload.width,
          height: payload.height,
          baseBlob,
          comparisonBlob,
          diffBlob,
          diffPixels: diffCount,
          totalPixels,
          diffRatio: totalPixels > 0 ? diffCount / totalPixels : 0,
          sizeMismatch: payload.sizeMismatch,
          ...(payload.missingBase ? { missingBase: true } : {}),
          ...(payload.missingComparison ? { missingComparison: true } : {}),
        },
      };
      self.postMessage(response);
    } catch (error: unknown) {
      const response: PixelCompareWorkerResponse = {
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      };
      self.postMessage(response);
    }
  },
);
