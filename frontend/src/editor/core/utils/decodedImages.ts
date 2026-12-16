const decoded = new WeakMap<Blob, HTMLImageElement>();

/**
 * Records an already-loaded image of `blob`'s pixels, so `useImageFile` can draw it
 * on its first render instead of loading the blob again. The image must show the
 * same picture as the blob. Held weakly: the entry lives as long as the blob.
 */
export function rememberDecodedImage(
  blob: Blob,
  image: HTMLImageElement,
): void {
  decoded.set(blob, image);
}

export function decodedImage(blob: Blob): HTMLImageElement | undefined {
  return decoded.get(blob);
}
