import { useEffect, useState } from "react";
import {
  ViewerLoading,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import type { ImagePages } from "@editor/components/viewer/nonpdf/ImageStage";

/** Shown at this size when an SVG declares none of its own. */
const FALLBACK_SIZE = { width: 800, height: 600 };

export interface Size {
  width: number;
  height: number;
}

export const turnedSize = ({ width, height }: Size, rotation: number): Size =>
  rotation % 180 === 0 ? { width, height } : { width: height, height: width };

interface PageImageProps {
  /** Must be memoised: a new identity reloads the page. */
  pages: ImagePages;
  index: number;
  alt: string;
  /** The image's own size, or null until `onSize` has reported it. */
  natural: Size | null;
  /** Must be stable. */
  onSize: (index: number, size: Size) => void;
  scale: number;
  rotation: number;
  /** Waits this long before reading, so a page scrolled straight past is never decoded. */
  loadDelayMs?: number;
}

/** One page of an image file, holding its decoded bytes only while mounted. */
export function PageImage({
  pages,
  index,
  alt,
  natural,
  onSize,
  scale,
  rotation,
  loadDelayMs = 0,
}: PageImageProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    let objectUrl: string | null = null;
    setFailed(false);
    setUrl(null);
    const load = () =>
      pages.load(index).then(
        (blob) => {
          if (!current) return;
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        },
        () => current && setFailed(true),
      );
    const timer = setTimeout(() => void load(), loadDelayMs);
    return () => {
      current = false;
      clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pages, index, loadDelayMs]);

  if (failed) return <ViewerReadError />;
  const turned = natural && turnedSize(natural, rotation);
  return (
    <>
      {(!url || !natural) && <ViewerLoading />}
      {url && (
        <div
          className="nonpdf-stage__frame"
          style={
            turned
              ? {
                  width: Math.floor(turned.width * scale),
                  height: Math.floor(turned.height * scale),
                }
              : { display: "none" }
          }
        >
          <img
            className="nonpdf-stage__image"
            src={url}
            alt={alt}
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              onSize(
                index,
                naturalWidth && naturalHeight
                  ? { width: naturalWidth, height: naturalHeight }
                  : FALLBACK_SIZE,
              );
            }}
            onError={() => setFailed(true)}
            style={
              natural
                ? {
                    width: natural.width * scale,
                    height: natural.height * scale,
                    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                  }
                : undefined
            }
          />
        </div>
      )}
    </>
  );
}
