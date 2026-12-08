import type { HandlerFactory } from "@embedpdf/plugin-annotation";
import type {
  PdfAnnotationObject,
  Position,
  Rect,
  Size,
} from "@embedpdf/models";
import { getImageMetadata } from "@embedpdf/models";

const wrapped = new WeakSet<object>();

/**
 * Turns an image clockwise by `turns` quarter turns, as bytes and a data URL. A JPEG stays
 * JPEG: as PNG a photo grows several times over, and it has no transparency to keep.
 * `swapped` is set when decoding swapped the image's sides: the browser applies a JPEG's
 * EXIF orientation, but EmbedPDF sized the stamp from the raw pixels.
 */
async function turnImage(
  data: ArrayBuffer,
  turns: number,
): Promise<{ buffer: ArrayBuffer; dataUrl: string; swapped: boolean } | null> {
  const meta = getImageMetadata(data);
  const bitmap = await createImageBitmap(new Blob([data]));
  const swapped =
    meta?.mimeType === "image/jpeg" &&
    meta.width !== meta.height &&
    bitmap.width === meta.height &&
    bitmap.height === meta.width;
  const sideways = turns % 2 === 1;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? bitmap.height : bitmap.width;
  canvas.height = sideways ? bitmap.width : bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  // Not canvas.toBlob: Chrome encodes it in idle time, which takes ~1 s while the viewer is busy.
  const dataUrl =
    meta?.mimeType === "image/jpeg"
      ? canvas.toDataURL("image/jpeg", 0.92)
      : canvas.toDataURL("image/png");
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { buffer: bytes.buffer, dataUrl, swapped };
}

/**
 * Swaps a rect's width and height about `centre` (default: its own), keeping it on the
 * page and shrinking it evenly if it no longer fits.
 */
export function turnRect(rect: Rect, page: Size, centre?: Position): Rect {
  const scale = Math.min(
    1,
    page.width / rect.size.height,
    page.height / rect.size.width,
  );
  const width = rect.size.height * scale;
  const height = rect.size.width * scale;
  const cx = centre?.x ?? rect.origin.x + rect.size.width / 2;
  const cy = centre?.y ?? rect.origin.y + rect.size.height / 2;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
  return {
    origin: {
      x: clamp(cx - width / 2, page.width - width),
      y: clamp(cy - height / 2, page.height - height),
    },
    size: { width, height },
  };
}

/**
 * Places image stamps upright on a turned page by turning the image itself.
 * EmbedPDF's `insertUpright` stores a counter-rotation instead, which its engine
 * draws squashed and sideways, so the tool must not also set it.
 * `getViewTurns` returns the view rotation in quarter turns.
 */
export function uprightImageStampHandler<
  A extends PdfAnnotationObject,
  TId extends string,
>(
  base: HandlerFactory<A, TId>,
  getViewTurns: () => number,
): HandlerFactory<A, TId> {
  if (wrapped.has(base)) return base;
  const factory: HandlerFactory<A, TId> = {
    annotationType: base.annotationType,
    create(context) {
      // pageRotation includes the view rotation; only the page's own /Rotate is undone.
      const pageTurns = (((context.pageRotation - getViewTurns()) % 4) + 4) % 4;
      const turns = (4 - pageTurns) % 4;
      if (turns === 0) return base.create(context);
      // EmbedPDF clamps the unturned rect to the page, which shifts it near an edge.
      let clickedAt: Position | undefined;
      // Clicks are ignored while an image turns, so one click places one stamp.
      let turning = false;
      const handler = base.create({
        ...context,
        onCommit: (annotation, createContext) => {
          const data =
            createContext && "data" in createContext
              ? createContext.data
              : undefined;
          if (!data) {
            context.onCommit(annotation, createContext);
            return;
          }
          turning = true;
          void turnImage(data, turns)
            .catch(() => null)
            .then((turned) => {
              turning = false;
              if (!turned) {
                context.onCommit(annotation, createContext);
                return;
              }
              const stamp = annotation as A & { imageSrc?: string };
              context.onCommit(
                {
                  ...annotation,
                  ...(stamp.imageSrc ? { imageSrc: turned.dataUrl } : {}),
                  rect:
                    (turns % 2 === 1) !== turned.swapped
                      ? turnRect(annotation.rect, context.pageSize, clickedAt)
                      : annotation.rect,
                },
                {
                  ...createContext,
                  data: turned.buffer,
                } as typeof createContext,
              );
            });
        },
      });
      const onPointerDown = handler.onPointerDown;
      if (!onPointerDown) return handler;
      return {
        ...handler,
        onPointerDown: (pos, ...rest) => {
          if (turning) return;
          clickedAt = pos;
          onPointerDown(pos, ...rest);
        },
      };
    },
  };
  wrapped.add(factory);
  return factory;
}
