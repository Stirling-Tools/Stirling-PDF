import type { ImagePages } from "@editor/components/viewer/nonpdf/ImageStage";
import { readFileAsArrayBuffer } from "@editor/components/viewer/nonpdf/readFileAsArrayBuffer";
import { detectFileExtension } from "@editor/utils/fileUtils";

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
};

/** Undefined for a name the browser cannot show as an image. */
export const imageMimeType = (name: string): string | undefined =>
  IMAGE_MIME_TYPES[detectFileExtension(name)];

async function readTiffPages(
  file: File,
  maxPixels: number,
): Promise<ImagePages> {
  const { decode, decodeImage, toRGBA8 } = await import("utif2");
  const bytes = await readFileAsArrayBuffer(file);
  // Directories without a width (tag 256) hold metadata rather than a page.
  const directories = decode(bytes).filter((ifd) => ifd.t256);
  if (directories.length === 0) throw new Error("The TIFF holds no images");
  return {
    count: directories.length,
    load: async (index) => {
      // Decoded into a copy so visited pages do not pile up in memory.
      const page = { ...directories[index] };
      const [width, height] = [page.t256, page.t257].map(Number);
      if (width * height > maxPixels) throw new Error("The page is too large");
      decodeImage(bytes, page);
      const canvas = document.createElement("canvas");
      canvas.width = page.width;
      canvas.height = page.height;
      const pixels = new Uint8ClampedArray(toRGBA8(page));
      canvas
        .getContext("2d")
        ?.putImageData(new ImageData(pixels, page.width, page.height), 0, 0);
      return new Promise((resolve, reject) =>
        canvas.toBlob((blob) =>
          blob ? resolve(blob) : reject(new Error("The page is too large")),
        ),
      );
    },
  };
}

/**
 * Browsers other than Safari cannot show TIFF, so its pages are decoded here.
 * Loading a TIFF page of more than `maxPixels` throws before it is decoded.
 */
export async function readImagePages(
  file: File,
  maxPixels = Infinity,
): Promise<ImagePages> {
  const extension = detectFileExtension(file.name);
  if (["tif", "tiff"].includes(extension) || file.type === "image/tiff") {
    return readTiffPages(file, maxPixels);
  }
  const type = file.type || imageMimeType(file.name) || "";
  return {
    count: 1,
    load: async () =>
      file.type === type ? file : file.slice(0, file.size, type),
  };
}
