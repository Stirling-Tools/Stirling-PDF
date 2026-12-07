import type { HandlerFactory } from "@embedpdf/plugin-annotation";
import type {
  PdfAnnotationObject,
  Position,
  Rect,
  Size,
} from "@embedpdf/models";

const wrapped = new WeakSet<object>();

/** Turns an image clockwise by `turns` quarter turns, as PNG bytes and a data URL. */
async function turnImage(
  data: ArrayBuffer,
  turns: number,
): Promise<{ buffer: ArrayBuffer; dataUrl: string } | null> {
  const bitmap = await createImageBitmap(new Blob([data]));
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
  // Bytes come from the data URL rather than canvas.toBlob: Chrome encodes toBlob in idle
  // time, which while the viewer is busy waits out its full one-second timeout.
  const dataUrl = canvas.toDataURL("image/png");
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { buffer: bytes.buffer, dataUrl };
}

/** Swaps a rect's width and height about `centre` (default: its own), keeping it on the page. */
export function turnRect(rect: Rect, page: Size, centre?: Position): Rect {
  const width = Math.min(rect.size.height, page.width);
  const height = Math.min(rect.size.width, page.height);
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
 *
 * EmbedPDF's own route (`insertUpright`) records a counter-rotation on the
 * annotation instead, and its engine then draws the image into the unturned
 * rect, so on a page turned a quarter the stamp comes out squashed and
 * sideways. A pre-turned image in a plain rect renders the same in every
 * viewer. The tool using this must not also set `insertUpright`.
 * `getViewTurns` gives the view rotation in quarter turns.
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
      // EmbedPDF's pageRotation includes the view rotation. Only the page's own /Rotate is
      // undone, so a turned view leaves the stamp square to the page like its other content.
      const pageTurns = (((context.pageRotation - getViewTurns()) % 4) + 4) % 4;
      const turns = (4 - pageTurns) % 4;
      if (turns === 0) return base.create(context);
      // EmbedPDF clamps the unturned rect to the page before committing. Near an edge only
      // the unturned rect crosses, that moves its centre, so turn about the click instead.
      let clickedAt: Position | undefined;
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
          // Read now: another click can land while the image is turning.
          const centre = clickedAt;
          void turnImage(data, turns)
            .catch(() => null)
            .then((turned) => {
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
                    turns % 2 === 1
                      ? turnRect(annotation.rect, context.pageSize, centre)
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
          clickedAt = pos;
          onPointerDown(pos, ...rest);
        },
      };
    },
  };
  wrapped.add(factory);
  return factory;
}
