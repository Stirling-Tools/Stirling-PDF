import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { SelectionState } from "@editor/tools/pdfTextEditor/types";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  listLocalFontsIfGranted,
  type LocalFont,
} from "@editor/tools/pdfTextEditor/util/localFonts";
import {
  fontCanBeCompleted,
  fontCompletionFor,
  fontCompletionsGeneration,
  lookalikeFamilyFor,
  originalFontLookedUp,
  resolveOriginalFonts,
  setClosestFont,
  subscribeFontCompletions,
} from "@editor/tools/pdfTextEditor/util/documentFontCompletion";
import {
  loadedExternalFonts,
  subscribeExternalFonts,
} from "@editor/tools/pdfTextEditor/util/externalFonts";
import { isDocumentFontId } from "@editor/tools/pdfTextEditor/util/fontFamily";
import { matchableSample } from "@editor/tools/pdfTextEditor/util/matchableSample";
import {
  isScanRun,
  rankFacesForDrawnText,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { fitInSlices } from "@editor/tools/pdfTextEditor/commands/scanFitSlices";
import {
  loadBundledScanFaces,
  loadDeviceScanFacesIfAllowed,
  loadScriptScanFaces,
  scanScriptsOf,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";

const closestTried = new WeakMap<EditorDocument, Set<string>>();
const unsampledAt = new WeakMap<EditorDocument, Map<string, number>>();

/** Changes whenever a completion font is found or forgotten. */
export function useFontCompletionsGeneration(): number {
  return useSyncExternalStore(
    subscribeFontCompletions,
    fontCompletionsGeneration,
    fontCompletionsGeneration,
  );
}

/** The pages' document fonts as one comparable string, empty for none. JSON, since a font name from the PDF can hold any separator. */
function documentFontsKey(pages: EditorViewState["pages"]): string {
  const ids = new Set<string>();
  for (const page of pages)
    for (const run of page.runs)
      if (!isScanRun(run) && isDocumentFontId(run.fontId)) ids.add(run.fontId);
  return ids.size === 0 ? "" : JSON.stringify([...ids].sort());
}

function fontIdsOf(fontsKey: string): string[] {
  return JSON.parse(fontsKey) as string[];
}

function selectedFontOf(
  pages: EditorViewState["pages"],
  runIds: string[],
): string | null {
  if (runIds.length !== 1) return null;
  for (const page of pages)
    for (const run of page.runs) if (run.id === runIds[0]) return run.fontId;
  return null;
}

/** Resolves what completes each embedded font: its installed or served original once font lists are in, else the closest face, matched in the background. */
export function useDocumentFontCompletion(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
  externalFonts: LocalFont[] | null,
): void {
  // The picker lists installed fonts when it opens; an edit can need them before that.
  useEffect(() => {
    void listLocalFontsIfGranted();
  }, []);

  const fontsKey = useMemo(() => documentFontsKey(state.pages), [state.pages]);
  const selectedFont = useRef<string | null>(null);
  useEffect(() => {
    selectedFont.current = selectedFontOf(state.pages, selection.runIds);
  }, [state.pages, selection.runIds]);
  const wakeMatching = useRef<() => void>(() => {});
  useEffect(() => wakeMatching.current(), [state.pages]);

  useEffect(() => {
    const doc = store.document;
    if (!doc || !externalFonts || !fontsKey) return;
    void resolveOriginalFonts(
      doc.module,
      fontIdsOf(fontsKey),
      () => store.document === doc,
    );
  }, [store, externalFonts, fontsKey]);

  useEffect(() => {
    const doc = store.document;
    if (!doc || !fontsKey) return;
    const tried = closestTried.get(doc) ?? new Set<string>();
    closestTried.set(doc, tried);
    const unsampled = unsampledAt.get(doc) ?? new Map<string, number>();
    unsampledAt.set(doc, unsampled);
    const fontIds = fontIdsOf(fontsKey);
    let stopped = false;
    let running = false;
    let wokenWhileRunning = false;
    const live = () => !stopped && store.document === doc;

    const wanted = (fontId: string) => {
      if (tried.has(fontId) || fontCompletionFor(fontId)) return false;
      if (unsampled.get(fontId) === doc.loadedPages().length) return false;
      if (!fontCanBeCompleted(doc.module, fontId)) return false;
      // With font lists in, the original gets its chance first; one found later still takes over.
      return !loadedExternalFonts()?.length || originalFontLookedUp(fontId);
    };
    const nextFont = () => {
      const selected = selectedFont.current;
      if (selected && fontIds.includes(selected) && wanted(selected))
        return selected;
      return fontIds.find(wanted) ?? null;
    };

    // Cut off part-way: the matcher that replaced this one may already have passed the font by.
    const release = (fontId: string) => {
      tried.delete(fontId);
      wakeMatching.current();
    };

    const matchClosest = async () => {
      if (running) {
        wokenWhileRunning = true;
        return;
      }
      running = true;
      try {
        await Promise.all([
          loadBundledScanFaces(),
          loadDeviceScanFacesIfAllowed(),
        ]).catch(() => undefined);
        // live() before nextFont(): a font handle outlives its document only as a
        // dangling pointer, and PDFium reading one crashes the tab.
        while (live()) {
          const fontId = nextFont();
          if (!fontId) break;
          const lookalike = await lookalikeFamilyFor(fontId);
          if (!live()) break;
          if (lookalike) {
            tried.add(fontId);
            setClosestFont(fontId, lookalike);
            continue;
          }
          const sample = matchableSample(doc, fontId);
          if (!sample) {
            unsampled.set(fontId, doc.loadedPages().length);
            continue;
          }
          unsampled.delete(fontId);
          tried.add(fontId);
          await loadScriptScanFaces(scanScriptsOf(sample.text)).catch(
            () => undefined,
          );
          if (!live()) {
            release(fontId);
            break;
          }
          const ranked = await fitInSlices(
            () => rankFacesForDrawnText(doc, sample.page, sample.captured),
            live,
          ).catch((err: unknown) => {
            console.warn("[pdf-editor] no closest font found", err);
            return [];
          });
          if (!ranked) release(fontId);
          else if (ranked[0]) setClosestFont(fontId, ranked[0].style.family);
        }
      } finally {
        running = false;
      }
      if (wokenWhileRunning && live()) {
        wokenWhileRunning = false;
        void matchClosest();
      }
    };

    const wake = () => void matchClosest();
    wakeMatching.current = wake;
    const unsubscribeCompletions = subscribeFontCompletions(wake);
    const unsubscribeFonts = subscribeExternalFonts(wake);
    wake();
    return () => {
      stopped = true;
      wakeMatching.current = () => {};
      unsubscribeCompletions();
      unsubscribeFonts();
    };
  }, [store, fontsKey]);
}
