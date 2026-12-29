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
  /** What the stamp was drawn from. */
  config: SignParameters;
  /** Set when the text had to shrink to fit its page. */
  shrunk?: { lineHeight: number; fullScale: number };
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

/** Longest wait for a stamp to be written before the swap goes ahead anyway. */
const WRITE_TIMEOUT_MS = 2000;

/** Resolves once the annotation is in the document; commit() can return sooner. */
function whenWritten(
  annotationApi: AnnotationCapability,
  id: string,
): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, WRITE_TIMEOUT_MS);
    const unsubscribe = annotationApi.onAnnotationEvent((event) => {
      if (
        event.type === "create" &&
        event.committed &&
        event.annotation.id === id
      ) {
        finish();
      }
    });
  });
}

/** The stamp with this id, if it can be swapped for a redrawn one. */
function replaceableStamp(
  annotationApi: AnnotationCapability,
  id: string,
): PdfStampAnnoObject | null {
  const selected = annotationApi.getSelectedAnnotations();
  if (selected.some(({ object }) => object.id !== id)) return null;
  const tracked = annotationApi.getAnnotationById(id);
  if (!tracked || tracked.commitState === "deleted") return null;
  const { object } = tracked;
  return object.type === PdfAnnotationSubtype.STAMP && !object.rotation
    ? object
    : null;
}

/**
 * Redraws the last placed text from new settings, unless another annotation is
 * selected. It need not be selected itself: clicking a settings field deselects it.
 * A stamp's image is fixed when it is created, so each change swaps in a new
 * stamp. Undo treats the swaps as the original placement: it takes the text off
 * the page in one step. Text the user has rotated is left alone, because
 * EmbedPDF draws a stamp created with a rotation squashed.
 */
export function usePlacedTextUpdate(): (config: SignParameters) => void {
  const { provides: annotationApi } = useAnnotationCapability();
  const { provides: historyApi } = useHistoryCapability();
  const { registry } = useRegistry();
  const documentReady = useDocumentReady();
  const { signatureConfig, storeImageData, setSignaturesApplied } =
    useSignature();
  const configRef = useRef(signatureConfig);
  configRef.current = signatureConfig;
  const placedRef = useRef<PlacedText | null>(null);
  const wantedRef = useRef<SignParameters | null>(null);
  const runningRef = useRef(false);

  useEffect(() => {
    placedRef.current = null;
    if (!annotationApi || !documentReady) return;
    return annotationApi.onAnnotationEvent((event) => {
      if (event.type !== "create" || event.committed) return;
      const { annotation } = event;
      const config = configRef.current;
      if (
        config?.signatureType === "text" &&
        annotation.type === PdfAnnotationSubtype.STAMP &&
        annotation.subject === textStampSubject(config.signerName)
      ) {
        placedRef.current = { id: annotation.id, config };
      }
    });
  }, [annotationApi, documentReady]);

  const redraw = useCallback(
    async (config: SignParameters) => {
      const placed = placedRef.current;
      if (
        !annotationApi ||
        !placed ||
        hasSameSignatureAppearance(placed.config, config)
      )
        return;
      const current = replaceableStamp(annotationApi, placed.id);
      if (!current) return;
      const { pageIndex } = current;
      const core = registry?.getStore().getState().core;
      const documentId = core?.activeDocumentId;
      const page = documentId
        ? core?.documents[documentId]?.document?.pages[pageIndex]
        : undefined;
      const before = createTextStampImage(placed.config);
      const natural = createTextStampImage(config);
      if (!page || !before || !natural) return;

      const turns = uprightTurns(page.rotation);
      const sideways = turns % 2 === 1;
      const lineHeight = sideways
        ? current.rect.size.width
        : current.rect.size.height;
      const { shrunk } = placed;
      // Keeps a size the user dragged the text to, but not one it shrank to.
      const fullScale =
        shrunk && Math.abs(shrunk.lineHeight - lineHeight) < 0.01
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
      if (!drawn) return;
      let dataUrl = drawn.dataUrl;
      let data = await (await fetch(dataUrl)).arrayBuffer();
      if (turns !== 0) {
        const turned = await turnImage(data, turns);
        if (!turned) return;
        ({ dataUrl, buffer: data } = turned);
      }
      // Drawing is async, and the calls below act on the active document.
      if (
        registry?.getStore().getState().core.activeDocumentId !== documentId ||
        !replaceableStamp(annotationApi, placed.id)
      )
        return;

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
        rect: resizeFromTextStart(
          current.rect,
          sideways ? { width: height, height: width } : { width, height },
          turns,
          page.size,
        ),
      };
      storeImageData(next.id, dataUrl);
      const written = whenWritten(annotationApi, next.id);
      annotationApi.createAnnotation(pageIndex, next, { data });
      placedRef.current = {
        id: next.id,
        config,
        shrunk:
          scale < fullScale ? { lineHeight: height, fullScale } : undefined,
      };
      // The old stamp stays until then, so the text does not blink.
      await written;
      // Deleting clears the selection, whichever annotation it was on.
      const selected = annotationApi.getSelectedAnnotation()?.object;
      replacedStampIds.add(placed.id);
      annotationApi.deleteAnnotation(pageIndex, placed.id);
      if (selected) {
        annotationApi.selectAnnotation(
          selected.pageIndex,
          selected.id === placed.id ? next.id : selected.id,
        );
      }
      historyApi?.purgeByMetadata<{ annotationIds?: string[] }>((metadata) =>
        Boolean(metadata?.annotationIds?.includes(placed.id)),
      );
      setSignaturesApplied(false);
    },
    [annotationApi, historyApi, registry, storeImageData, setSignaturesApplied],
  );

  return useCallback(
    (config: SignParameters) => {
      wantedRef.current = config;
      if (runningRef.current) return;
      runningRef.current = true;
      // One swap at a time; settings that change meanwhile fold into the next.
      const run = async () => {
        try {
          while (wantedRef.current) {
            const wanted = wantedRef.current;
            wantedRef.current = null;
            await redraw(wanted);
          }
        } catch (error) {
          console.error("Could not update the placed text:", error);
        } finally {
          runningRef.current = false;
        }
      };
      void run();
    },
    [redraw],
  );
}
