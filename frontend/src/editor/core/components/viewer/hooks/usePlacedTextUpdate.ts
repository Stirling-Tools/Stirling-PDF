import { useCallback, useEffect, useRef } from "react";
import { useRegistry } from "@embedpdf/core/react";
import type { AnnotationCapability } from "@embedpdf/plugin-annotation";
import { useAnnotationCapability } from "@embedpdf/plugin-annotation/react";
import { useHistoryCapability } from "@embedpdf/plugin-history/react";
import {
  PdfAnnotationSubtype,
  uuidV4,
  type PdfStampAnnoObject,
  type Rect,
  type Size,
} from "@embedpdf/models";
import {
  hasSameSignatureAppearance,
  useSignature,
} from "@editor/contexts/SignatureContext";
import { createTextStampImage } from "@editor/components/viewer/textStampImage";
import {
  turnImage,
  uprightTurns,
} from "@editor/components/viewer/uprightImageStampHandler";
import { useDocumentReady } from "@editor/components/viewer/hooks/useDocumentReady";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";

const TEXT_STAMP_SUBJECT_PREFIX = "Text Signature";

export function textStampSubject(text: string | undefined): string {
  return `${TEXT_STAMP_SUBJECT_PREFIX} - ${text}`;
}

const replacedStampIds = new Set<string>();

/** Whether this stamp was deleted only because a redrawn one took its place. */
export function wasReplacedByRedraw(annotationId: string): boolean {
  return replacedStampIds.has(annotationId);
}

interface PlacedText {
  id: string;
  /** The tool session that placed it. */
  session: symbol;
  /** What the stamp was drawn from. */
  config: SignParameters;
  /** Set when the text had to shrink to fit its page. */
  shrunk?: { lineHeight: number; fullScale: number };
  /**
   * Set once redrawn. `from` still has the corner the text was placed at, which
   * `rect` loses when the page edge pushes longer text back.
   */
  redrawn?: { rect: Rect; from: Rect };
}

/**
 * Resizes a text stamp's rect so the text's top left corner, as read, stays put
 * unless the page edge is in the way. `turns` is how far the stamp's image is
 * turned clockwise on its page, and `size` is measured on that page.
 */
export function resizeFromTextStart(
  rect: Rect,
  size: Size,
  turns: number,
  page: Size,
): Rect {
  const growsLeft = turns === 1 || turns === 2;
  const growsUp = turns === 2 || turns === 3;
  const x = growsLeft
    ? rect.origin.x + rect.size.width - size.width
    : rect.origin.x;
  const y = growsUp
    ? rect.origin.y + rect.size.height - size.height
    : rect.origin.y;
  return {
    origin: {
      x: Math.max(0, Math.min(x, page.width - size.width)),
      y: Math.max(0, Math.min(y, page.height - size.height)),
    },
    size,
  };
}

/** Longest single wait for EmbedPDF to write a change. */
const WRITE_TIMEOUT_MS = 10_000;

const isIdle = (annotationApi: AnnotationCapability) =>
  !annotationApi.getState().hasPendingChanges;

/**
 * Resolves true once every annotation change is in the document, or false if
 * that takes too long.
 */
function whenIdle(annotationApi: AnnotationCapability): Promise<boolean> {
  if (isIdle(annotationApi)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (idle: boolean) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(idle);
    };
    const timer = setTimeout(() => finish(false), WRITE_TIMEOUT_MS);
    const unsubscribe = annotationApi.onStateChange(() => {
      if (isIdle(annotationApi)) finish(true);
    });
  });
}

const NOT_DRAWN = "The placed text could not be drawn";

type WriteResult = "written" | "removed" | "timedOut";

/**
 * Resolves "written" once the annotation is in the document, which can be after
 * commit() returns, or "removed" if it is deleted first, such as by undo.
 */
function whenWritten(
  annotationApi: AnnotationCapability,
  id: string,
): Promise<WriteResult> {
  return new Promise((resolve) => {
    const finish = (result: WriteResult) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(result);
    };
    const timer = setTimeout(() => finish("timedOut"), WRITE_TIMEOUT_MS);
    const unsubscribe = annotationApi.onAnnotationEvent((event) => {
      if (event.type === "loaded" || event.annotation.id !== id) return;
      if (event.type === "delete") finish("removed");
      else if (event.type === "create" && event.committed) finish("written");
    });
  });
}

/** Ignores the rounding a rect can pick up when it is written to the PDF. */
const isSameLength = (a: number, b: number) => Math.abs(a - b) < 0.01;

const isSameRect = (a: Rect, b: Rect) =>
  isSameLength(a.origin.x, b.origin.x) &&
  isSameLength(a.origin.y, b.origin.y) &&
  isSameLength(a.size.width, b.size.width) &&
  isSameLength(a.size.height, b.size.height);

/** The stamp with this id, if it can be swapped for a redrawn one. */
function replaceableStamp(
  annotationApi: AnnotationCapability,
  id: string,
): PdfStampAnnoObject | null {
  const tracked = annotationApi.getAnnotationById(id);
  if (!tracked || tracked.commitState === "deleted") return null;
  const { object } = tracked;
  return object.type === PdfAnnotationSubtype.STAMP && !object.rotation
    ? object
    : null;
}

/**
 * Redraws the last placed text from new settings, unless another annotation is
 * selected when they change. It need not be selected itself: clicking a settings
 * field deselects it. Empty text is not drawn, so the last text stays.
 * A stamp's image is fixed when it is created, so each change swaps in a new
 * stamp. Undo treats the swaps as the original placement: it takes the text off
 * the page in one step. Text the user has rotated is left alone, because
 * EmbedPDF draws a stamp created with a rotation squashed.
 *
 * Only text placed during the current `placedTextSessionRef` session is redrawn.
 * `settlePlacedText` resolves when no swap is under way. It tries a failed one
 * again, and rejects if that fails too or takes too long; export before it
 * resolves can miss the latest settings or hold both stamps.
 */
export function usePlacedTextUpdate(): {
  updatePlacedText: (config: SignParameters) => void;
  settlePlacedText: () => Promise<void>;
} {
  const { provides: annotationApi } = useAnnotationCapability();
  const { provides: historyApi } = useHistoryCapability();
  const { registry } = useRegistry();
  const documentReady = useDocumentReady();
  const {
    signatureConfig,
    storeImageData,
    setSignaturesApplied,
    placedTextSessionRef,
  } = useSignature();
  const configRef = useRef(signatureConfig);
  configRef.current = signatureConfig;
  const placedRef = useRef<PlacedText | null>(null);
  const wantedRef = useRef<SignParameters | null>(null);
  const runningRef = useRef<Promise<void> | null>(null);
  const failedRef = useRef<SignParameters | null>(null);

  useEffect(() => {
    placedRef.current = null;
    failedRef.current = null;
    if (!annotationApi || !documentReady) return;
    return annotationApi.onAnnotationEvent((event) => {
      if (event.type !== "create" || event.committed) return;
      const { annotation } = event;
      const config = configRef.current;
      const session = placedTextSessionRef.current;
      if (
        session &&
        config?.signatureType === "text" &&
        annotation.type === PdfAnnotationSubtype.STAMP &&
        annotation.subject === textStampSubject(config.signerName)
      ) {
        placedRef.current = { id: annotation.id, session, config };
        // A failed redraw belongs to the text placed before this one.
        failedRef.current = null;
      }
    });
  }, [annotationApi, documentReady, placedTextSessionRef]);

  const redraw = useCallback(
    async (config: SignParameters) => {
      const placed = placedRef.current;
      if (
        !annotationApi ||
        !placed ||
        placed.session !== placedTextSessionRef.current ||
        !config.signerName?.trim()
      )
        return;
      const retry = () => {
        wantedRef.current ??= config;
      };
      // EmbedPDF asks for a stamp's picture once, as it is created. Behind a
      // write under way that is before the stamp exists, and it stays invisible.
      const idle = await whenIdle(annotationApi);
      const current = replaceableStamp(annotationApi, placed.id);
      if (!current) return;
      if (!idle) return retry();
      if (hasSameSignatureAppearance(placed.config, config)) return;
      const { pageIndex } = current;
      const core = registry?.getStore().getState().core;
      const documentId = core?.activeDocumentId;
      const page = documentId
        ? core?.documents[documentId]?.document?.pages[pageIndex]
        : undefined;
      const before = createTextStampImage(placed.config);
      const natural = createTextStampImage(config);
      if (!page) return;
      if (!before || !natural) throw new Error(NOT_DRAWN);

      const turns = uprightTurns(page.rotation);
      const sideways = turns % 2 === 1;
      const lineHeight = sideways
        ? current.rect.size.width
        : current.rect.size.height;
      const { shrunk } = placed;
      // Keeps a size the user dragged the text to, but not one it shrank to.
      const fullScale =
        shrunk && isSameLength(shrunk.lineHeight, lineHeight)
          ? shrunk.fullScale
          : lineHeight / before.displayHeight;
      const [pageAlong, pageAcross] = sideways
        ? [page.size.height, page.size.width]
        : [page.size.width, page.size.height];
      const scale = Math.min(
        fullScale,
        pageAlong / natural.displayWidth,
        pageAcross / natural.displayHeight,
      );
      const width = natural.displayWidth * scale;
      const height = natural.displayHeight * scale;
      const drawn = createTextStampImage(config, { width, height });
      if (!drawn) throw new Error(NOT_DRAWN);
      let dataUrl = drawn.dataUrl;
      let data = await (await fetch(dataUrl)).arrayBuffer();
      if (turns !== 0) {
        const turned = await turnImage(data, turns);
        if (!turned) throw new Error(NOT_DRAWN);
        ({ dataUrl, buffer: data } = turned);
      }
      // Drawing is async, and the calls below act on the active document.
      if (registry?.getStore().getState().core.activeDocumentId !== documentId)
        return;
      const latest = replaceableStamp(annotationApi, placed.id);
      if (!latest) return;
      // The user can move or resize the stamp meanwhile.
      if (!isIdle(annotationApi) || !isSameRect(latest.rect, current.rect))
        return retry();

      const { redrawn } = placed;
      // A stamp the user has since moved or resized starts from its new place.
      const from =
        redrawn && isSameRect(redrawn.rect, current.rect)
          ? redrawn.from
          : current.rect;
      const rect = resizeFromTextStart(
        from,
        sideways ? { width: height, height: width } : { width, height },
        turns,
        page.size,
      );
      const next: PdfStampAnnoObject & {
        imageSrc: string;
        customData: { toolId: string };
      } = {
        type: PdfAnnotationSubtype.STAMP,
        name: current.name,
        flags: current.flags,
        author: current.author,
        subject: textStampSubject(config.signerName),
        imageSrc: dataUrl,
        pageIndex,
        id: uuidV4(),
        created: new Date(),
        // Without it the viewer adds one after the commit, as its own undo step.
        customData: { toolId: "stamp" },
        rect,
      };
      storeImageData(next.id, dataUrl);
      const written = whenWritten(annotationApi, next.id);
      annotationApi.createAnnotation(pageIndex, next, { data });
      placedRef.current = {
        id: next.id,
        session: placed.session,
        config,
        shrunk:
          scale < fullScale ? { lineHeight: height, fullScale } : undefined,
        redrawn: { rect, from },
      };
      const dropHistory = (id: string) =>
        historyApi?.purgeByMetadata<{ annotationIds?: string[] }>((metadata) =>
          Boolean(metadata?.annotationIds?.includes(id)),
        );
      // The old stamp stays until then, so the text does not blink.
      const result = await written;
      const old = annotationApi.getAnnotationById(placed.id);
      const moved = old !== null && !isSameRect(old.object.rect, current.rect);
      if (result !== "written" || moved) {
        // Undone, not written or out of date: keep the old stamp instead.
        if (annotationApi.getAnnotationById(next.id)) {
          replacedStampIds.add(next.id);
          annotationApi.deleteAnnotation(pageIndex, next.id);
        }
        dropHistory(next.id);
        if (placedRef.current?.id === next.id) placedRef.current = placed;
        if (result === "timedOut")
          throw new Error("The redrawn text was not written in time");
        if (result === "written") retry();
        return;
      }
      // Deleting clears the selection, whichever annotation it was on.
      const selected = annotationApi
        .getSelectedAnnotations()
        .map(({ object }) => (object.id === placed.id ? next.id : object.id));
      replacedStampIds.add(placed.id);
      annotationApi.deleteAnnotation(pageIndex, placed.id);
      if (selected.length > 0) annotationApi.setSelection(selected);
      dropHistory(placed.id);
      setSignaturesApplied(false);
      if (!(await whenIdle(annotationApi)))
        throw new Error("The text it replaces was not removed in time");
    },
    [
      annotationApi,
      historyApi,
      registry,
      storeImageData,
      setSignaturesApplied,
      placedTextSessionRef,
    ],
  );

  const startRedraw = useCallback(
    (config: SignParameters) => {
      wantedRef.current = config;
      if (runningRef.current) return;
      // One swap at a time; settings that change meanwhile fold into the next.
      const run = async () => {
        while (wantedRef.current) {
          const wanted = wantedRef.current;
          wantedRef.current = null;
          failedRef.current = null;
          try {
            await redraw(wanted);
          } catch (error) {
            console.error("Could not update the placed text:", error);
            failedRef.current = wanted;
          }
        }
        runningRef.current = null;
      };
      runningRef.current = Promise.resolve().then(run);
    },
    [redraw],
  );

  const updatePlacedText = useCallback(
    (config: SignParameters) => {
      const placedId = placedRef.current?.id;
      const selected = annotationApi?.getSelectedAnnotations() ?? [];
      if (selected.some(({ object }) => object.id !== placedId)) return;
      startRedraw(config);
    },
    [annotationApi, startRedraw],
  );

  const settlePlacedText = useCallback(async () => {
    if (!runningRef.current && failedRef.current) {
      startRedraw(failedRef.current);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("The placed text is still being updated")),
        WRITE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([runningRef.current, tooLong]);
    } finally {
      clearTimeout(timer);
    }
    if (failedRef.current) {
      throw new Error("The placed text could not be updated");
    }
  }, [startRedraw]);

  return { updatePlacedText, settlePlacedText };
}
