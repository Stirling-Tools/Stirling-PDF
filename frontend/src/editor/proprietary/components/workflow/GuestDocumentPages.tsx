import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Icon } from "@editor/ui/Icon";
import { pdfWorkerManager } from "@editor/services/pdfWorkerManager";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import styles from "@editor/components/workflow/GuestDocumentPages.module.css";

/**
 * A mark on the document, in fractions of the page as displayed (crop box, after the
 * page's rotation) from its top-left corner: the space the server draws wet signatures in.
 */
export interface GuestMark {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  dataUrl: string;
}

export interface GuestStamp {
  dataUrl: string;
  /** Width over height of the image, so a new mark keeps its shape. */
  aspect: number;
}

interface PageInfo {
  width: number;
  height: number;
}

// A new mark spans this much of the page width, as Sign's default placement does.
const DEFAULT_MARK_WIDTH = 0.25;
const MIN_MARK_WIDTH = 0.05;
const RENDER_WIDTH = 900;
// Not crypto.randomUUID: guest links can be served over plain HTTP, where it doesn't exist.
let nextMarkId = 0;

/** Every page of the request, with the signer's marks placed, moved and resized on top. */
export function GuestDocumentPages({
  pdf,
  marks,
  onMarksChange,
  stamp,
  disabled,
}: {
  pdf: Blob;
  marks: GuestMark[];
  onMarksChange: (marks: GuestMark[]) => void;
  /** The signature a click on a page places, if the signer has one ready. */
  stamp: GuestStamp | null;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    (async () => {
      try {
        opened = await pdfWorkerManager.createDocument(
          await pdf.arrayBuffer(),
          {
            disableAutoFetch: true,
            disableStream: true,
          },
        );
        const info: PageInfo[] = [];
        for (let i = 1; i <= opened.numPages; i++) {
          const viewport = (await opened.getPage(i)).getViewport({ scale: 1 });
          info.push({ width: viewport.width, height: viewport.height });
        }
        if (cancelled) return;
        setDoc(opened);
        setPages(info);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (opened) void pdfWorkerManager.destroyDocument(opened);
    };
  }, [pdf]);

  if (failed) {
    return (
      <p className={styles.message}>
        {t(
          "workflow.participant.previewFailed",
          "This document can't be shown here. Download it to read it.",
        )}
      </p>
    );
  }
  if (!doc) {
    return (
      <p className={styles.message}>
        {t("workflow.participant.loadingDocument", "Loading document...")}
      </p>
    );
  }

  const update = (id: string, change: Partial<GuestMark>) =>
    onMarksChange(
      marks.map((mark) => (mark.id === id ? { ...mark, ...change } : mark)),
    );

  return (
    <div className={styles.pages} data-testid="guest-document-pages">
      {pages.map((info, index) => (
        <GuestPage
          key={index}
          doc={doc}
          index={index}
          info={info}
          placing={!!stamp && !disabled}
          marks={marks.filter((mark) => mark.page === index)}
          onPlace={(x, y) => {
            if (!stamp) return;
            const width = DEFAULT_MARK_WIDTH;
            const height = (width * info.width) / stamp.aspect / info.height;
            onMarksChange([
              ...marks,
              {
                id: `mark-${nextMarkId++}`,
                page: index,
                x: clamp(x - width / 2, 0, 1 - width),
                y: clamp(y - height / 2, 0, 1 - height),
                width,
                height,
                dataUrl: stamp.dataUrl,
              },
            ]);
          }}
          onMove={update}
          onRemove={(id) =>
            onMarksChange(marks.filter((mark) => mark.id !== id))
          }
          disabled={disabled}
        />
      ))}
    </div>
  );
}

function GuestPage({
  doc,
  index,
  info,
  placing,
  marks,
  onPlace,
  onMove,
  onRemove,
  disabled,
}: {
  doc: PDFDocumentProxy;
  index: number;
  info: PageInfo;
  placing: boolean;
  marks: GuestMark[];
  onPlace: (x: number, y: number) => void;
  onMove: (id: string, change: Partial<GuestMark>) => void;
  onRemove: (id: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    (async () => {
      const page = await doc.getPage(index + 1);
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const viewport = page.getViewport({ scale: RENDER_WIDTH / info.width });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext("2d");
      if (!context) return;
      const render = page.render({ canvas, canvasContext: context, viewport });
      task = render;
      await render.promise.catch(() => {});
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, index, info.width]);

  /** Follows the pointer from a press until release, in page fractions. */
  const drag = (
    event: ReactPointerEvent,
    onDelta: (dx: number, dy: number) => void,
  ) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = pageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (e: PointerEvent) =>
      onDelta(
        (e.clientX - startX) / rect.width,
        (e.clientY - startY) / rect.height,
      );
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      ref={pageRef}
      className={`${styles.page} ${placing ? styles.placing : ""}`}
      style={{ aspectRatio: `${info.width} / ${info.height}` }}
      aria-label={t("workflow.participant.pageLabel", "Page {{page}}", {
        page: index + 1,
      })}
      data-testid={`guest-page-${index + 1}`}
      onClick={(event) => {
        if (!placing) return;
        const rect = event.currentTarget.getBoundingClientRect();
        onPlace(
          (event.clientX - rect.left) / rect.width,
          (event.clientY - rect.top) / rect.height,
        );
      }}
    >
      <canvas
        ref={canvasRef}
        className={`${styles.canvas} ${privateContentClassName}`}
      />
      {marks.map((mark) => (
        <div
          key={mark.id}
          className={styles.mark}
          data-testid="guest-mark"
          style={{
            left: `${mark.x * 100}%`,
            top: `${mark.y * 100}%`,
            width: `${mark.width * 100}%`,
            height: `${mark.height * 100}%`,
          }}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            const { x, y } = mark;
            drag(event, (dx, dy) =>
              onMove(mark.id, {
                x: clamp(x + dx, 0, 1 - mark.width),
                y: clamp(y + dy, 0, 1 - mark.height),
              }),
            );
          }}
        >
          <img
            src={mark.dataUrl}
            alt=""
            className={`${styles.markImage} ${privateContentClassName}`}
            draggable={false}
          />
          {!disabled && (
            <>
              <button
                type="button"
                className={styles.remove}
                aria-label={t(
                  "workflow.participant.removeMark",
                  "Remove signature",
                )}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onRemove(mark.id)}
              >
                <Icon name="x" size={12} />
              </button>
              <span
                className={styles.resize}
                aria-hidden
                onPointerDown={(event) => {
                  const { width, height } = mark;
                  const aspect = height / width;
                  drag(event, (dx) => {
                    const next = clamp(width + dx, MIN_MARK_WIDTH, 1 - mark.x);
                    onMove(mark.id, {
                      width: next,
                      height: Math.min(next * aspect, 1 - mark.y),
                    });
                  });
                }}
              />
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
