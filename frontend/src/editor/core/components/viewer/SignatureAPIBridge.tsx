import {
  useImperativeHandle,
  forwardRef,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { useAnnotationCapability } from "@embedpdf/plugin-annotation/react";
import { useRegistry } from "@embedpdf/core/react";
import {
  PdfAnnotationName,
  PdfAnnotationSubtype,
  getImageMetadata,
  uuidV4,
  type PdfAnnotationObject,
  type PdfStampAnnoObject,
} from "@embedpdf/models";
import { useSignature } from "@editor/contexts/SignatureContext";
import { turnImage } from "@editor/components/viewer/uprightImageStampHandler";
import type {
  SignatureAPI,
  AnnotationRect,
} from "@editor/components/viewer/viewerTypes";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";
import { useDocumentReady } from "@editor/components/viewer/hooks/useDocumentReady";
import { usePlacedSignatureTracking } from "@editor/components/viewer/hooks/usePlacedSignatureTracking";

// The signature tools stash the source image on stamp annotations via custom fields
type StampAnnotation = PdfAnnotationObject & {
  imageSrc?: unknown;
  imageData?: unknown;
  appearance?: unknown;
  stampData?: unknown;
  contents?: unknown;
  data?: unknown;
  customData?: unknown;
  asset?: unknown;
};

/**
 * Connects the PDF signature (stamp/ink) tools to the shared ViewerContext and SignatureContext.
 */

// Minimum allowed width/height (in pixels) for a signature image or text stamp.
// This prevents rendering issues and ensures signatures are always visible and usable.
const MIN_SIGNATURE_DIMENSION = 12;

// Use 2x oversampling to improve text rendering quality (anti-aliasing) when generating signature images.
// This provides a good balance between visual fidelity and performance/memory usage.
const TEXT_OVERSAMPLE_FACTOR = 2;

const extractDataUrl = (
  value: unknown,
  depth = 0,
  visited: Set<unknown> = new Set(),
): string | undefined => {
  if (!value || depth > 6) return undefined;

  // Prevent circular references
  if (typeof value === "object" && visited.has(value)) {
    return undefined;
  }

  if (typeof value === "string") {
    return value.startsWith("data:image") ? value : undefined;
  }

  if (typeof value === "object") {
    visited.add(value);

    if (Array.isArray(value)) {
      for (const entry of value) {
        const result = extractDataUrl(entry, depth + 1, visited);
        if (result) return result;
      }
    } else {
      for (const key of Object.keys(value)) {
        const result = extractDataUrl(
          (value as Record<string, unknown>)[key],
          depth + 1,
          visited,
        );
        if (result) return result;
      }
    }
  }

  return undefined;
};

const createTextStampImage = (
  config: SignParameters,
  displaySize?: { width: number; height: number } | null,
): {
  dataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  displayWidth: number;
  displayHeight: number;
} | null => {
  const text = (config.signerName ?? "").trim();
  if (!text) {
    return null;
  }

  const fontSize = config.fontSize ?? 16;
  const fontFamily = config.fontFamily ?? "Helvetica";
  const textColor = config.textColor ?? "#000000";

  const paddingX = Math.max(4, Math.round(fontSize * 0.8));
  const paddingY = Math.max(4, Math.round(fontSize * 0.6));

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) {
    return null;
  }

  measureCtx.font = `${fontSize}px ${fontFamily}`;
  const metrics = measureCtx.measureText(text);
  const textWidth = Math.ceil(metrics.width);
  const naturalWidth = Math.max(
    MIN_SIGNATURE_DIMENSION,
    textWidth + paddingX * 2,
  );
  const naturalHeight = Math.max(
    MIN_SIGNATURE_DIMENSION,
    Math.ceil(fontSize + paddingY * 2),
  );

  const scale =
    displaySize && naturalWidth > 0 && naturalHeight > 0
      ? Math.min(
          displaySize.width / naturalWidth,
          displaySize.height / naturalHeight,
        )
      : 1;

  const displayWidth = Math.max(MIN_SIGNATURE_DIMENSION, naturalWidth * scale);
  const displayHeight = Math.max(
    MIN_SIGNATURE_DIMENSION,
    naturalHeight * scale,
  );

  const canvasWidth = Math.max(
    MIN_SIGNATURE_DIMENSION,
    Math.round(displayWidth * TEXT_OVERSAMPLE_FACTOR),
  );
  const canvasHeight = Math.max(
    MIN_SIGNATURE_DIMENSION,
    Math.round(displayHeight * TEXT_OVERSAMPLE_FACTOR),
  );

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const effectiveScale = scale * TEXT_OVERSAMPLE_FACTOR;
  ctx.scale(effectiveScale, effectiveScale);

  ctx.fillStyle = textColor;
  ctx.font = `${fontSize}px ${fontFamily}`;
  ctx.textAlign = config.textAlign || "left";
  ctx.textBaseline = "middle";

  const horizontalPadding = paddingX;
  const verticalCenter = naturalHeight / 2;

  let xPosition = horizontalPadding;
  if (config.textAlign === "center") {
    xPosition = naturalWidth / 2;
  } else if (config.textAlign === "right") {
    xPosition = naturalWidth - horizontalPadding;
  }

  ctx.fillText(text, xPosition, verticalCenter);

  return {
    dataUrl: canvas.toDataURL("image/png"),
    pixelWidth: canvasWidth,
    pixelHeight: canvasHeight,
    displayWidth,
    displayHeight,
  };
};

/** Largest share of the page's width and height a directly placed image takes. */
const PLACED_IMAGE_PAGE_FRACTION = 0.5;

/** Where on a page a click landed, as fractions of the unrotated page (y down). */
const clampToPage = (v: number, max: number) => Math.max(0, Math.min(v, max));

interface PageClick {
  pageIndex: number;
  x: number;
  y: number;
}

/**
 * Maps a point on a page as shown, as fractions of its box, back to the
 * unrotated page. `turns` is the clockwise quarter turns it is shown at.
 */
export function unturnPagePoint(
  u: number,
  v: number,
  turns: number,
): { x: number; y: number } {
  switch (((turns % 4) + 4) % 4) {
    case 1:
      return { x: v, y: 1 - u };
    case 2:
      return { x: 1 - u, y: 1 - v };
    case 3:
      return { x: 1 - v, y: u };
    default:
      return { x: u, y: v };
  }
}

interface SignatureAPIBridgeProps {
  /** When true (sign tool context), the general ink/pen annotation tool is blocked. */
  isSignMode?: boolean;
}

export const SignatureAPIBridge = forwardRef<
  SignatureAPI,
  SignatureAPIBridgeProps
>(function SignatureAPIBridge({ isSignMode = false }, ref) {
  const { provides: annotationApi } = useAnnotationCapability();
  const { registry } = useRegistry();
  const {
    signatureConfig,
    storeImageData,
    isPlacementMode,
    placementSize,
    setPlacementSize,
    setSignaturesApplied,
    setSignatureApiReady,
    isApplyingSignatures,
  } = useSignature();
  const documentReady = useDocumentReady();
  const lastStampImageRef = useRef<string | null>(null);
  // The last press, if it was on a page: a pasted image goes there.
  const lastPageClickRef = useRef<PageClick | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const pageEl =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-page-index]")
          : null;
      const box = pageEl?.getBoundingClientRect();
      if (!pageEl || !box || box.width === 0 || box.height === 0) {
        lastPageClickRef.current = null;
        return;
      }
      const viewTurns =
        (
          registry?.getPlugin("rotate")?.provides?.() as
            | { getRotation(): number }
            | undefined
        )?.getRotation() ?? 0;
      const pageTurns = Number(pageEl.dataset.pageRotation ?? 0);
      lastPageClickRef.current = {
        pageIndex: Number(pageEl.dataset.pageIndex),
        ...unturnPagePoint(
          (e.clientX - box.left) / box.width,
          (e.clientY - box.top) / box.height,
          viewTurns + pageTurns,
        ),
      };
    };
    // Capture, so a handler that stops the event can't hide the press.
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [registry]);
  const placedSignatureIdsRef = useRef(new Set<string>());

  useEffect(() => {
    placedSignatureIdsRef.current.clear();
  }, [
    signatureConfig?.signatureType,
    signatureConfig?.signatureData,
    signatureConfig?.signerName,
    signatureConfig?.fontFamily,
    signatureConfig?.fontSize,
    signatureConfig?.textColor,
    signatureConfig?.textAlign,
  ]);

  // Runs after the imperative handle is attached, so callers can use it straight away.
  const apiReady = Boolean(annotationApi && documentReady);
  useEffect(() => {
    setSignatureApiReady(apiReady);
    return () => setSignatureApiReady(false);
  }, [apiReady, setSignatureApiReady]);

  // When entering sign mode, deactivate any active annotation tool immediately.
  // Only signature-specific tools (signatureInk, stamp) should be usable.
  useEffect(() => {
    if (isSignMode && annotationApi && documentReady) {
      annotationApi.setActiveTool(null);
    }
  }, [isSignMode, annotationApi, documentReady]);

  const applyStampDefaults = useCallback(
    (
      imageSrc: string,
      subject: string,
      size?: { width: number; height: number },
    ) => {
      if (!annotationApi) return;

      annotationApi.setToolDefaults("stamp", {
        imageSrc,
        subject,
        ...(size
          ? { imageSize: { width: size.width, height: size.height } }
          : {}),
      });
    },
    [annotationApi],
  );

  const configureStampDefaults = useCallback(async () => {
    if (!annotationApi || !signatureConfig) {
      return;
    }

    try {
      if (
        signatureConfig.signatureType === "text" &&
        signatureConfig.signerName
      ) {
        const textStamp = createTextStampImage(signatureConfig, placementSize);
        if (textStamp) {
          const displaySize = placementSize ?? {
            width: textStamp.displayWidth,
            height: textStamp.displayHeight,
          };
          lastStampImageRef.current = textStamp.dataUrl;
          applyStampDefaults(
            textStamp.dataUrl,
            `Text Signature - ${signatureConfig.signerName}`,
            displaySize,
          );
        }
        return;
      }

      if (signatureConfig.signatureData) {
        lastStampImageRef.current = signatureConfig.signatureData;
        applyStampDefaults(
          signatureConfig.signatureData,
          `Digital Signature - ${signatureConfig.reason || "Document signing"}`,
          placementSize ?? undefined,
        );
        return;
      }
    } catch (error) {
      console.error("Error preparing signature defaults:", error);
    }
  }, [annotationApi, signatureConfig, placementSize, applyStampDefaults]);

  // Enable keyboard deletion of selected annotations
  useEffect(() => {
    // Always enable delete key when we have annotation API and are in sign mode
    if (!annotationApi || isPlacementMode === undefined || !documentReady)
      return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isApplyingSignatures) return;
      // Skip delete/backspace while a text input/textarea is focused (e.g., editing textbox)
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const editable = target?.getAttribute?.("contenteditable");
      if (tag === "input" || tag === "textarea" || editable === "true") {
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        const selectedAnnotation = annotationApi.getSelectedAnnotation?.();

        if (selectedAnnotation) {
          const annotation = selectedAnnotation;
          const pageIndex = annotation.object?.pageIndex || 0;
          const id = annotation.object?.id;

          // For STAMP annotations, ensure image data is preserved before deletion
          if (annotation.object?.type === 13 && id) {
            // Get current annotation data to ensure we have latest image data stored
            const pageAnnotationsTask = annotationApi.getPageAnnotations?.({
              pageIndex,
            });
            if (pageAnnotationsTask) {
              pageAnnotationsTask
                .toPromise()
                .then((pageAnnotations: PdfAnnotationObject[]) => {
                  const currentAnn: StampAnnotation | undefined =
                    pageAnnotations?.find(
                      (ann: PdfAnnotationObject) => ann.id === id,
                    );
                  const imageSrc = currentAnn?.imageSrc;
                  if (typeof imageSrc === "string") {
                    // Ensure the image data is stored in our persistent store
                    storeImageData(id, imageSrc);
                  }
                })
                .catch(console.error);
            }
          }

          // Use EmbedPDF's native deletion which should integrate with history.
          // deleteSelected isn't on the typed capability.
          const withDeleteSelected = annotationApi as {
            deleteSelected?: () => void;
          };
          if (withDeleteSelected.deleteSelected) {
            withDeleteSelected.deleteSelected();
          } else {
            // Fallback to direct deletion - less ideal for history
            if (id) {
              annotationApi.deleteAnnotation(pageIndex, id);
            }
          }
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [annotationApi, storeImageData, isPlacementMode, isApplyingSignatures]);

  useImperativeHandle(
    ref,
    () => ({
      addImageSignature: (
        signatureData: string,
        x: number,
        y: number,
        width: number,
        height: number,
        pageIndex: number,
      ) => {
        if (!annotationApi) return;

        // Create image stamp annotation with proper image data

        const annotationId = uuidV4();

        // Store image data in our persistent store
        storeImageData(annotationId, signatureData);

        annotationApi.createAnnotation(pageIndex, {
          type: PdfAnnotationSubtype.STAMP,
          rect: {
            origin: { x, y },
            size: { width, height },
          },
          author: "Digital Signature",
          subject: "Digital Signature",
          pageIndex: pageIndex,
          id: annotationId,
          created: new Date(),
          // Store image data in multiple places to ensure history captures it
          imageSrc: signatureData,
          contents: signatureData, // Some annotation systems use contents
          data: signatureData, // Try data field
          imageData: signatureData, // Try imageData field
          appearance: signatureData, // Try appearance field
        });
        setSignaturesApplied(false);
      },

      lastPressWasOnPage: () => lastPageClickRef.current !== null,

      placeImage: async (pastedDataUrl: string) => {
        const click = lastPageClickRef.current;
        const core = registry?.getStore().getState().core;
        const page = click
          ? core?.documents[core.activeDocumentId ?? ""]?.document?.pages[
              click.pageIndex
            ]
          : undefined;
        if (!annotationApi || !click || !page) return false;
        const pageIndex = click.pageIndex;
        let dataUrl = pastedDataUrl;
        let buffer = await (await fetch(dataUrl)).arrayBuffer();
        // On a page with its own rotation the image itself is turned, as the
        // stamp tool's click does, so it shows upright.
        const turns = (4 - (page.rotation % 4)) % 4;
        if (turns !== 0) {
          const turned = await turnImage(buffer, turns);
          if (!turned) return false;
          ({ buffer, dataUrl } = turned);
        }
        const meta = getImageMetadata(buffer);
        if (!meta || meta.mimeType === "application/pdf") return false;
        const scale = Math.min(
          1,
          (page.size.width * PLACED_IMAGE_PAGE_FRACTION) / meta.width,
          (page.size.height * PLACED_IMAGE_PAGE_FRACTION) / meta.height,
        );
        const width = meta.width * scale;
        const height = meta.height * scale;
        // The same annotation the stamp tool commits on a click, so it renders,
        // is tracked and is applied the same way.
        const annotation: PdfStampAnnoObject & { imageSrc: string } = {
          type: PdfAnnotationSubtype.STAMP,
          name: PdfAnnotationName.Image,
          subject: "Digital Signature",
          flags: ["print"],
          imageSrc: dataUrl,
          pageIndex,
          id: uuidV4(),
          created: new Date(),
          rect: {
            // Centred on the click, kept on the page.
            origin: {
              x: clampToPage(
                click.x * page.size.width - width / 2,
                page.size.width - width,
              ),
              y: clampToPage(
                click.y * page.size.height - height / 2,
                page.size.height - height,
              ),
            },
            size: { width, height },
          },
        };
        // Before the create, whose listener would otherwise fall back to the
        // last stamp the tool was armed with.
        storeImageData(annotation.id, dataUrl);
        lastStampImageRef.current = dataUrl;
        annotationApi.setActiveTool(null);
        annotationApi.createAnnotation(pageIndex, annotation, { data: buffer });
        annotationApi.selectAnnotation(pageIndex, annotation.id);
        return true;
      },

      activateDrawMode: () => {
        if (!annotationApi) return;

        // Use signatureInk (not ink) so the annotation pen tool stays unaffected
        annotationApi.setActiveTool("signatureInk");

        const activeTool = annotationApi.getActiveTool();
        if (activeTool && activeTool.id === "signatureInk") {
          annotationApi.setToolDefaults("signatureInk", {
            color: "#000000",
            thickness: 2,
            lineWidth: 2,
            strokeWidth: 2,
            width: 2,
          });
        }
      },

      activateSignaturePlacementMode: () => {
        if (!annotationApi || !signatureConfig) return;

        configureStampDefaults()
          .then(() => {
            annotationApi.setActiveTool(null);
            annotationApi.setActiveTool("stamp");
          })
          .catch((error) => {
            console.error("Error activating signature tool:", error);
          });
      },

      updateDrawSettings: (color: string, size: number) => {
        if (!annotationApi) return;

        // Always update ink tool defaults - use multiple property names for compatibility
        annotationApi.setToolDefaults("ink", {
          color: color,
          thickness: size,
          lineWidth: size,
          strokeWidth: size,
          width: size,
        });

        // Only reactivate ink if it was already the active tool — never auto-activate it.
        // This prevents the ink (pen annotation) tool from being activated when
        // updateDrawSettings is called on sign-tool mount.
        const currentTool = annotationApi.getActiveTool();
        if (currentTool?.id === "ink") {
          annotationApi.setActiveTool(null);
          setTimeout(() => {
            annotationApi.setActiveTool("ink");
          }, 50);
        }
      },

      activateDeleteMode: () => {
        if (!annotationApi) return;
        // Activate selection tool to allow selecting and deleting annotations
        // Users can click annotations to select them, then press Delete key or right-click to delete
        annotationApi.setActiveTool("select");
      },

      deleteAnnotation: (annotationId: string, pageIndex: number) => {
        if (!annotationApi) return;

        // Before deleting, try to preserve image data for potential undo
        const pageAnnotationsTask = annotationApi.getPageAnnotations?.({
          pageIndex,
        });
        if (pageAnnotationsTask) {
          pageAnnotationsTask
            .toPromise()
            .then((pageAnnotations: PdfAnnotationObject[]) => {
              const annotation: StampAnnotation | undefined =
                pageAnnotations?.find(
                  (ann: PdfAnnotationObject) => ann.id === annotationId,
                );
              const imageSrc = annotation?.imageSrc;
              if (
                annotation &&
                annotation.type === PdfAnnotationSubtype.STAMP &&
                typeof imageSrc === "string"
              ) {
                // Store image data before deletion
                storeImageData(annotationId, imageSrc);
              }
            })
            .catch(console.error);
        }

        // Delete specific annotation by ID
        annotationApi.deleteAnnotation(pageIndex, annotationId);
      },

      selectAnnotation: (annotationId: string, pageIndex: number) => {
        annotationApi?.selectAnnotation(pageIndex, annotationId);
      },

      deactivateTools: () => {
        if (!annotationApi) return;
        annotationApi.setActiveTool(null);
      },

      getPageAnnotations: async (pageIndex: number): Promise<unknown[]> => {
        if (!annotationApi || !annotationApi.getPageAnnotations) {
          console.warn("getPageAnnotations not available");
          return [];
        }

        try {
          const pageAnnotationsTask = annotationApi.getPageAnnotations({
            pageIndex,
          });
          if (pageAnnotationsTask && pageAnnotationsTask.toPromise) {
            const annotations = await pageAnnotationsTask.toPromise();
            return annotations || [];
          }
          return [];
        } catch (error) {
          console.error(
            `Error getting annotations for page ${pageIndex}:`,
            error,
          );
          return [];
        }
      },

      moveAnnotation: (
        pageIndex: number,
        annotationId: string,
        newRect: AnnotationRect,
      ) => {
        if (!annotationApi) return;
        // v2.7.0 moveAnnotation moves a stamp to a full rect (not just a
        // Position) without regenerating the AP stream, keeping the image
        // intact. The installed types still declare the older Position-only
        // signature, so assert the rect overload the runtime actually accepts.
        const rectMove = annotationApi as unknown as {
          moveAnnotation?: (
            pageIndex: number,
            annotationId: string,
            rect: AnnotationRect,
          ) => void;
        };
        rectMove.moveAnnotation?.(pageIndex, annotationId, newRect);
      },
    }),
    [
      annotationApi,
      signatureConfig,
      placementSize,
      setSignaturesApplied,
      applyStampDefaults,
      configureStampDefaults,
      registry,
    ],
  );

  useEffect(() => {
    if (!annotationApi?.onAnnotationEvent || !documentReady) {
      return;
    }

    const unsubscribe = annotationApi.onAnnotationEvent((event) => {
      if (event.type !== "create" && event.type !== "update") {
        return;
      }

      const annotation = event.annotation as StampAnnotation;
      if (annotation.type !== PdfAnnotationSubtype.STAMP) return;
      const annotationId: string | undefined = annotation?.id;
      if (!annotationId) {
        return;
      }

      // Mark signatures as not applied when a new signature is placed
      const isSignatureStamp =
        annotation?.type === PdfAnnotationSubtype.STAMP &&
        isSignMode &&
        isPlacementMode &&
        signatureConfig !== null;

      if (event.type === "create" && isSignatureStamp) {
        setSignaturesApplied(false);
        placedSignatureIdsRef.current.add(annotationId);
      } else if (placedSignatureIdsRef.current.has(annotationId)) {
        const size = annotation?.rect?.size;
        if (size?.width > 0 && size?.height > 0) {
          setPlacementSize({ width: size.width, height: size.height });
        }
      }

      const directData =
        extractDataUrl(annotation.imageSrc) ||
        extractDataUrl(annotation.imageData) ||
        extractDataUrl(annotation.appearance) ||
        extractDataUrl(annotation.stampData) ||
        extractDataUrl(annotation.contents) ||
        extractDataUrl(annotation.data) ||
        extractDataUrl(annotation.customData) ||
        extractDataUrl(annotation.asset);

      const dataToStore = directData || lastStampImageRef.current;
      if (dataToStore) {
        storeImageData(annotationId, dataToStore);
      }
    });

    return () => {
      unsubscribe?.();
    };
  }, [
    annotationApi,
    storeImageData,
    setSignaturesApplied,
    setPlacementSize,
    isSignMode,
    isPlacementMode,
    signatureConfig,
    documentReady,
  ]);

  usePlacedSignatureTracking();

  useEffect(() => {
    if (!isSignMode || !isPlacementMode || !documentReady) {
      return;
    }

    let cancelled = false;
    configureStampDefaults()
      .then(() => {
        if (!cancelled && annotationApi?.getActiveTool()?.id === "stamp") {
          annotationApi.setActiveTool(null);
          annotationApi.setActiveTool("stamp");
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Error updating signature defaults:", error);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isSignMode,
    isPlacementMode,
    annotationApi,
    configureStampDefaults,
    placementSize,
    signatureConfig,
    documentReady,
  ]);

  return null; // This is a bridge component with no UI
});

SignatureAPIBridge.displayName = "SignatureAPIBridge";
