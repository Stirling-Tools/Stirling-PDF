import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { useFileSelectors } from "@editor/contexts/FileContext";
import { useThumbnailGeneration } from "@editor/hooks/useThumbnailGeneration";
import {
  SourceTrackPage,
  TrackPage,
  isSourcePage,
  sourcePageKey,
} from "@editor/components/pageTracks/types";
import { isPageImage } from "@editor/components/pageTracks/trackFileKind";
import { generateImageThumbnail } from "@editor/utils/thumbnailUtils";
import { thumbnailGenerationService } from "@editor/services/thumbnailGenerationService";

/** Pre-load a screen's worth either side so sideways scrolling stays smooth. */
const ROOT_MARGIN = "300px";
const MAX_IN_FLIGHT = 12;
const NOTIFY_MS = 60;
/** Longest side of an image page's tile, in pixels: near the 842px a PDF A4
 *  page renders its tile at, so an image is as sharp as its neighbours. */
const IMAGE_PAGE_THUMBNAIL_SIZE = 1024;
/** Sharp renders kept for zoomed-in tiles; each can be several megabytes. */
const MAX_SHARP_RENDERS = 24;

export interface TrackThumbnailStore {
  subscribe: (listener: () => void) => () => void;
  get: (key: string) => string | null;
  /** Ref callback for a page tile, driving lazy loading via intersection.
   *  A blank page has nothing to render and is not observed. */
  observe: (page: TrackPage) => (element: HTMLElement | null) => void;
  /**
   * A render of a PDF page at `scale` PDF pixels per point, sharper than its
   * thumbnail (scale 1), for a tile zoomed in past it. Resolves null for a
   * page that has no file or is an image. Only the most recent renders are
   * kept, so a cached one can be gone by the next call.
   */
  renderSharp: (page: SourceTrackPage, scale: number) => Promise<string | null>;
  /**
   * The sharpest finished render of the page still kept, for a tile mounting
   * mid-scroll to show at once rather than after a fresh render.
   */
  sharpestRender: (page: SourceTrackPage) => SharpRender | null;
}

export interface SharpRender {
  scale: number;
  src: string;
}

/**
 * Renders page thumbnails on demand, keyed by source page rather than by track
 * position, so a page keeps its image when it is moved, reordered or undone.
 *
 * Results live outside React state: a track can hold thousands of pages, and
 * pushing each arriving thumbnail through a prop would re-render every tile in
 * the track. Tiles subscribe individually via {@link useTrackThumbnail}.
 */
export function useTrackThumbnails(): TrackThumbnailStore {
  const selectors = useFileSelectors();
  const selectorsRef = useRef(selectors);
  selectorsRef.current = selectors;
  const { requestThumbnail, getThumbnailFromCache, addThumbnailToCache } =
    useThumbnailGeneration();

  const resolvedRef = useRef(new Map<string, string>());
  const listenersRef = useRef(new Set<() => void>());
  const inFlightRef = useRef(new Set<string>());
  const queueRef = useRef<SourceTrackPage[]>([]);
  const notifyTimerRef = useRef<number | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const pageByElementRef = useRef(new Map<Element, SourceTrackPage>());
  const elementByKeyRef = useRef(new Map<string, Element>());
  // Map order is use order, oldest first.
  const sharpRef = useRef(new Map<string, Promise<string | null>>());
  /** Finished renders by source page; each must also be in sharpRef, so eviction drops it. */
  const sharpestRef = useRef(new Map<string, SharpRender>());

  const scheduleNotify = useCallback(() => {
    if (notifyTimerRef.current != null) return;
    notifyTimerRef.current = window.setTimeout(() => {
      notifyTimerRef.current = null;
      listenersRef.current.forEach((listener) => listener());
    }, NOTIFY_MS);
  }, []);

  const pump = useCallback(() => {
    while (
      inFlightRef.current.size < MAX_IN_FLIGHT &&
      queueRef.current.length > 0
    ) {
      const page = queueRef.current.shift();
      if (!page) break;
      const key = sourcePageKey(page);
      if (resolvedRef.current.has(key) || inFlightRef.current.has(key))
        continue;

      const cached = getThumbnailFromCache(key);
      if (cached) {
        resolvedRef.current.set(key, cached);
        scheduleNotify();
        continue;
      }

      const file = selectors.getFile(page.sourceFileId);
      if (!file) continue;

      inFlightRef.current.add(key);
      const rendering = isPageImage(file)
        ? generateImageThumbnail(file, IMAGE_PAGE_THUMBNAIL_SIZE).then(
            (thumbnail) => {
              addThumbnailToCache(key, thumbnail, page.sourceFileId);
              return thumbnail;
            },
          )
        : requestThumbnail(key, file, page.sourcePageNumber);
      rendering
        .then((thumbnail) => {
          if (thumbnail) {
            resolvedRef.current.set(key, thumbnail);
            scheduleNotify();
          }
        })
        .catch((error) => {
          console.error("[PageTracks] thumbnail failed", error);
        })
        .finally(() => {
          inFlightRef.current.delete(key);
          pump();
        });
    }
  }, [
    addThumbnailToCache,
    getThumbnailFromCache,
    requestThumbnail,
    scheduleNotify,
    selectors,
  ]);

  const enqueue = useCallback(
    (page: SourceTrackPage) => {
      const key = sourcePageKey(page);
      if (resolvedRef.current.has(key) || inFlightRef.current.has(key)) return;
      if (queueRef.current.some((queued) => sourcePageKey(queued) === key))
        return;
      queueRef.current.push(page);
      pump();
    },
    [pump],
  );

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const page = pageByElementRef.current.get(entry.target);
          if (page) enqueue(page);
        });
      },
      { rootMargin: ROOT_MARGIN },
    );
    observerRef.current = observer;
    return () => {
      observer.disconnect();
      observerRef.current = null;
      pageByElementRef.current.clear();
      elementByKeyRef.current.clear();
      if (notifyTimerRef.current != null) {
        window.clearTimeout(notifyTimerRef.current);
        notifyTimerRef.current = null;
      }
    };
  }, [enqueue]);

  return useMemo<TrackThumbnailStore>(
    () => ({
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        return () => listenersRef.current.delete(listener);
      },
      get: (key) => resolvedRef.current.get(key) ?? null,
      observe: (page) => (element) => {
        if (!isSourcePage(page)) return;
        const observer = observerRef.current;
        const key = sourcePageKey(page);
        const previous = elementByKeyRef.current.get(key);
        if (previous && previous !== element) {
          observer?.unobserve(previous);
          pageByElementRef.current.delete(previous);
          elementByKeyRef.current.delete(key);
        }
        if (!element) return;
        elementByKeyRef.current.set(key, element);
        pageByElementRef.current.set(element, page);
        observer?.observe(element);
      },
      renderSharp: (page, scale) => {
        const pageKey = sourcePageKey(page);
        const key = `${pageKey}@${scale}`;
        const renders = sharpRef.current;
        const sharpest = sharpestRef.current;
        const cached = renders.get(key);
        if (cached) {
          renders.delete(key);
          renders.set(key, cached);
          return cached;
        }
        const file = selectorsRef.current.getFile(page.sourceFileId);
        if (!file || isPageImage(file)) return Promise.resolve(null);
        const rendering = thumbnailGenerationService
          .generateThumbnails(
            page.sourceFileId,
            file,
            [page.sourcePageNumber],
            { scale, quality: 0.9 },
          )
          .then(([result]) => (result?.success ? result.thumbnail : null))
          .catch(() => null)
          .then((thumbnail) => {
            if (!thumbnail) renders.delete(key);
            else if (
              renders.get(key) === rendering &&
              (sharpest.get(pageKey)?.scale ?? 0) <= scale
            ) {
              sharpest.set(pageKey, { scale, src: thumbnail });
            }
            return thumbnail;
          });
        renders.set(key, rendering);
        while (renders.size > MAX_SHARP_RENDERS) {
          const oldest = renders.keys().next().value;
          if (oldest === undefined) break;
          renders.delete(oldest);
          const cut = oldest.lastIndexOf("@");
          const oldestPage = oldest.slice(0, cut);
          if (
            sharpest.get(oldestPage)?.scale === Number(oldest.slice(cut + 1))
          ) {
            sharpest.delete(oldestPage);
          }
        }
        return rendering;
      },
      sharpestRender: (page) =>
        sharpestRef.current.get(sourcePageKey(page)) ?? null,
    }),
    [],
  );
}

/** Subscribes a single tile to its own page's thumbnail. */
export function useTrackThumbnail(
  store: TrackThumbnailStore,
  page: TrackPage,
): string | null {
  const key = isSourcePage(page) ? sourcePageKey(page) : null;
  return useSyncExternalStore(
    store.subscribe,
    () => (key == null ? null : store.get(key)),
    () => null,
  );
}
