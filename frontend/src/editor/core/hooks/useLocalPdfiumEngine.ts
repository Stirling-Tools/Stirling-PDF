import { useEffect, useRef, useState } from "react";
import { type Logger, type PdfEngine } from "@embedpdf/models";
import type { FontFallbackConfig } from "@embedpdf/engines/pdfium-worker-engine";
import {
  getFontBaseUrl,
  subscribeToFontBaseUrl,
} from "@editor/services/fontBaseUrl";
import { startEagerWasmCompilation } from "@editor/services/wasmPrecompiler";

interface LocalPdfiumEngineOptions {
  wasmUrl: string;
  logger?: Logger;
  encoderPoolSize?: number;
  fontFallback?: FontFallbackConfig | null;
}

/**
 * Destroy an engine once its documents are closed. Teardown has to be
 * unconditional: `closeAllDocuments` may be absent, return nothing, or throw,
 * and `wait` runs only one of its two callbacks, so a failed close would
 * otherwise leave the worker running for the lifetime of the app.
 */
function destroyEngine(engine: PdfEngine<Blob> | null): void {
  if (!engine) return;

  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    try {
      engine.destroy?.();
    } catch {
      // Nothing left to release once destroy itself fails.
    }
  };

  try {
    const closing = engine.closeAllDocuments?.();
    if (closing?.wait) {
      closing.wait(destroy, destroy);
    } else {
      destroy();
    }
  } catch {
    destroy();
  }
}

/**
 * Push an updated font base URL to an existing worker engine without
 * recreating it (recreation would discard unsaved edits).
 */
function postFontBaseUrl(engine: PdfEngine<Blob>, baseUrl: string): void {
  const executor = (engine as { executor?: unknown }).executor;
  if (!executor || typeof executor !== "object" || !("worker" in executor)) {
    return;
  }
  const worker = executor.worker;
  if (
    worker &&
    typeof worker === "object" &&
    "postMessage" in worker &&
    typeof worker.postMessage === "function"
  ) {
    worker.postMessage({ type: "stirlingSetFontBaseUrl", baseUrl });
  }
}

export function useLocalPdfiumEngine({
  wasmUrl,
  logger,
  encoderPoolSize,
  fontFallback,
}: LocalPdfiumEngineOptions) {
  const [engine, setEngine] = useState<PdfEngine<Blob> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const engineRef = useRef<PdfEngine<Blob> | null>(null);
  const initialFontBaseRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Reset per attempt so the render tree never exposes the engine this run is
    // about to destroy, nor a stale error left over from an earlier failure.
    setEngine(null);
    setError(null);
    setIsLoading(true);

    // The caller is still resolving the font base (desktop backend
    // discovery); the worker clones its config at creation, so creating the
    // engine now would freeze the wrong base into it.
    if (fontFallback === null) {
      return;
    }

    (async () => {
      try {
        startEagerWasmCompilation();
        const { createPdfiumEngine } =
          await import("@embedpdf/engines/pdfium-worker-engine");
        // The worker engine resolves pdfium from wasmUrl itself, so the
        // precompiled module (a main-thread optimization) must not gate
        // creation; awaiting it here would only delay the engine.
        initialFontBaseRef.current = fontFallback?.baseUrl ?? null;
        const pdfEngine = createPdfiumEngine(wasmUrl, {
          logger,
          encoderPoolSize,
          fontFallback,
        });
        if (cancelled) {
          destroyEngine(pdfEngine);
          return;
        }
        engineRef.current = pdfEngine;
        setEngine(pdfEngine);
        setIsLoading(false);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause : new Error(String(cause)));
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      const current = engineRef.current;
      engineRef.current = null;
      destroyEngine(current);
    };
  }, [wasmUrl, logger, encoderPoolSize, fontFallback]);

  useEffect(() => {
    if (!engine) return;
    const unsubscribe = subscribeToFontBaseUrl((baseUrl) => {
      postFontBaseUrl(engine, baseUrl);
    });
    const currentBase = getFontBaseUrl();
    if (
      initialFontBaseRef.current &&
      currentBase !== initialFontBaseRef.current
    ) {
      initialFontBaseRef.current = currentBase;
      postFontBaseUrl(engine, currentBase);
    }
    return unsubscribe;
  }, [engine]);

  return { engine, isLoading, error };
}
