import { useEffect, useState } from "react";
import {
  decodedImage,
  rememberDecodedImage,
} from "@editor/utils/decodedImages";

interface Loaded {
  blob: Blob;
  image: HTMLImageElement;
}

/**
 * `blob` decoded as an image for drawing on a canvas, or null until it loads or when it can't.
 * A blob whose image is already known is returned on the same render, so switching between
 * images never passes through null.
 */
export function useImageFile(blob: Blob | null): HTMLImageElement | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const known = blob ? decodedImage(blob) : undefined;

  useEffect(() => {
    if (!blob || decodedImage(blob)) return;
    let cancelled = false;
    const url = URL.createObjectURL(blob);
    const next = new Image();
    next.onload = () => {
      if (cancelled) return;
      rememberDecodedImage(blob, next);
      setLoaded({ blob, image: next });
    };
    next.src = url;
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [blob]);

  if (!blob) return null;
  return known ?? (loaded?.blob === blob ? loaded.image : null);
}
