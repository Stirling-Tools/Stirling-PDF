import { useSyncExternalStore } from "react";
import {
  fetchNotifications,
  type AppNotification,
} from "@editor/services/notifications";
import {
  hasLocalFile,
  loadRetryPayload,
  type RetryPayload,
} from "@editor/services/notificationRetry";

/** One polled store for however many bells are mounted. */

// TODO: read state is per-browser. Move it server-side when notifications get their own table.
const POLL_INTERVAL_MS = 30_000;
/** Focus/expose flaps shouldn't turn into a burst of reads right after one landed. */
const MIN_VISIBILITY_REFRESH_MS = 5_000;
const SEEN_STORAGE_KEY_PREFIX = "stirling.notifications.readThroughAt";

/** Null while the viewer is unknown: an unscoped marker would pre-read the next user's rows. */
function seenStorageKey(viewerKey: string | null): string | null {
  return viewerKey ? `${SEEN_STORAGE_KEY_PREFIX}.${viewerKey}` : null;
}

/** A time, not an id: an id points at nothing once its row leaves the list. */
function orderedAt(notification: AppNotification): number {
  return Date.parse(notification.lastSeenAt);
}

function readReadThrough(viewerKey: string | null): number | null {
  const key = seenStorageKey(viewerKey);
  if (!key) return null;
  try {
    const stored = Number(window.localStorage.getItem(key));
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  } catch {
    // Private mode: everything reads as unseen, which errs towards showing failures.
    return null;
  }
}

function writeReadThrough(viewerKey: string | null, at: number): void {
  const key = seenStorageKey(viewerKey);
  if (!key) return;
  try {
    window.localStorage.setItem(key, String(at));
  } catch {
    // The marker just will not survive a reload.
  }
}

/** Forget how far the departing reader got, for a build where the server names no viewer. */
export function clearNotificationReadState(): void {
  const key = seenStorageKey(snapshot.viewerKey);
  if (key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Nothing to clear that a read could trust anyway.
    }
  }
  publish({ ...snapshot, readThroughAt: null, viewerKey: null });
}

export interface NotificationDocumentState {
  hasLocalFile: boolean;
  retryPayload: RetryPayload | null;
}

const NO_DOCUMENT: NotificationDocumentState = {
  hasLocalFile: false,
  retryPayload: null,
};

/**
 * Whether this browser holds the document a row names, and so could run a fix over it. The server
 * says: a client inferring it from `sourceId` cannot see a smart folder's rows at all.
 */
export function isResolvableHere(notification: AppNotification): boolean {
  return notification.documentLocation === "BROWSER";
}

/**
 * Rows the server keeps on the reader's behalf. The server says which, so a smart-folder policy
 * run from the editor, whose document is this browser's, is not mistaken for one.
 */
function isHeldByServer(notification: AppNotification): boolean {
  return notification.heldByServer;
}

interface NotificationsSnapshot {
  notifications: AppNotification[];
  /** Keyed by fileId, so several rows about one document cost one lookup. */
  documents: Record<string, NotificationDocumentState>;
  /** Everything up to and including this time has been read. Epoch millis, never a row id. */
  readThroughAt: number | null;
  /** Who the marker belongs to, once a read has said. */
  viewerKey: string | null;
}

const NOTHING_LOADED: NotificationsSnapshot = {
  notifications: [],
  documents: {},
  readThroughAt: null,
  viewerKey: null,
};

let snapshot: NotificationsSnapshot = NOTHING_LOADED;
const subscribers = new Set<() => void>();
let pollTimer: number | null = null;
let inFlight: Promise<void> | null = null;
/** Bumped when polling starts or stops, so a read from a finished cycle cannot write. */
let cycle = 0;
let notifyQueued = false;
let lastReadStartedAt = 0;

function getSnapshot(): NotificationsSnapshot {
  return snapshot;
}

/**
 * Subscribers told on a microtask: a bell marks the list read from inside its own state updater, and
 * re-rendering the others from there is the render-phase update React refuses.
 */
function publish(next: NotificationsSnapshot): void {
  snapshot = next;
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    subscribers.forEach((notify) => notify());
  });
}

async function read(forCycle: number): Promise<void> {
  const {
    notifications: listed,
    viewerReviewsTeam,
    viewerKey,
  } = await fetchNotifications();
  if (forCycle !== cycle) return;

  const fileIds = [
    ...new Set(
      listed
        .filter(isResolvableHere)
        .map((notification) => notification.fileId)
        .filter((fileId): fileId is string => fileId !== null),
    ),
  ];
  const resolved = await Promise.all(
    fileIds.map(
      async (fileId) =>
        [
          fileId,
          {
            hasLocalFile: await hasLocalFile(fileId),
            retryPayload: await loadRetryPayload(fileId),
          },
        ] as const,
    ),
  );
  if (forCycle !== cycle) return;

  const documents = Object.fromEntries(resolved);
  // Presentation, not access: the server has already scoped these rows to the reader. A member is
  // shown what they can act on, plus what the server holds for them and nobody else.
  const visible = viewerReviewsTeam
    ? listed
    : listed.filter(
        // Asked, not left to the lookup missing: a hit on another id space would be a collision.
        (n) =>
          isHeldByServer(n) ||
          (isResolvableHere(n) &&
            Boolean(n.fileId && documents[n.fileId]?.hasLocalFile)),
      );

  // Per read, since signing in or out changes whose marker applies without remounting the bell.
  const next: NotificationsSnapshot = {
    ...snapshot,
    notifications: visible,
    documents,
    viewerKey,
    readThroughAt: readReadThrough(viewerKey),
  };
  // A poll that found no change must not re-render every bell every 30s.
  if (sameSnapshot(snapshot, next)) return;
  publish(next);
}

function sameDocumentState(
  a: NotificationDocumentState,
  b: NotificationDocumentState,
): boolean {
  if (a.hasLocalFile !== b.hasLocalFile) return false;
  if (a.retryPayload === b.retryPayload) return true;
  return JSON.stringify(a.retryPayload) === JSON.stringify(b.retryPayload);
}

function sameSnapshot(
  a: NotificationsSnapshot,
  b: NotificationsSnapshot,
): boolean {
  if (
    a.viewerKey !== b.viewerKey ||
    a.readThroughAt !== b.readThroughAt ||
    a.notifications.length !== b.notifications.length
  ) {
    return false;
  }
  if (JSON.stringify(a.notifications) !== JSON.stringify(b.notifications)) {
    return false;
  }
  const aKeys = Object.keys(a.documents);
  const bKeys = Object.keys(b.documents);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => {
    const left = a.documents[key];
    const right = b.documents[key];
    return Boolean(left && right && sameDocumentState(left, right));
  });
}

/** A caller arriving mid-read joins the one already running. */
function load(): Promise<void> {
  if (inFlight) return inFlight;
  lastReadStartedAt = Date.now();
  const pending = read(cycle).finally(() => {
    if (inFlight === pending) inFlight = null;
  });
  inFlight = pending;
  return pending;
}

/** Set while a fresh read is chained behind the one in flight, so callers share it. */
let freshReadQueued = false;

/**
 * A read that must observe a write the caller just made. It never joins a read already in
 * flight, because that read may have started before the write and would report the world
 * without it; a fresh read is chained behind it instead. Callers arriving in the same
 * window share the one chained read.
 */
function loadFresh(): void {
  const inFlightRead = inFlight;
  if (!inFlightRead) {
    void load();
    return;
  }
  if (freshReadQueued) return;
  freshReadQueued = true;
  void inFlightRead.finally(() => {
    freshReadQueued = false;
    // The last bell may have unmounted while the stale read was landing.
    if (subscribers.size === 0) return;
    void load();
  });
}

// A backgrounded tab otherwise reads every 30s for the whole session, on every page.
function pollIfWatching(): void {
  if (document.visibilityState === "visible") void load();
}

function startPolling(): void {
  cycle += 1;
  // Nothing counts as read until a read names the viewer, which errs towards showing failures.
  snapshot = NOTHING_LOADED;
  pollTimer = window.setInterval(pollIfWatching, POLL_INTERVAL_MS);
  document.addEventListener("visibilitychange", onVisibilityChange);
  void load();
}

/** Coming back to a stale bell is the case people notice, so catch up on return. */
function onVisibilityChange(): void {
  if (document.visibilityState !== "visible" || inFlight) return;
  if (Date.now() - lastReadStartedAt < MIN_VISIBILITY_REFRESH_MS) return;
  void load();
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  document.removeEventListener("visibilitychange", onVisibilityChange);
  // Drop anything in flight: its cycle has nobody watching it.
  cycle += 1;
  inFlight = null;
  snapshot = NOTHING_LOADED;
}

/** Polling lives exactly as long as there is a bell to show it. */
function subscribe(onStoreChange: () => void): () => void {
  subscribers.add(onStoreChange);
  if (subscribers.size === 1) startPolling();
  return () => {
    subscribers.delete(onStoreChange);
    if (subscribers.size === 0) stopPolling();
  };
}

function markAllSeen(): void {
  // The newest time in the list, not the first row's, so a re-sorted list cannot under-mark.
  const newest = Math.max(
    ...snapshot.notifications.map(orderedAt).filter(Number.isFinite),
  );
  if (!Number.isFinite(newest)) return;
  if (snapshot.readThroughAt !== null && newest <= snapshot.readThroughAt)
    return;
  writeReadThrough(snapshot.viewerKey, newest);
  publish({ ...snapshot, readThroughAt: newest });
}

function refresh(): void {
  // A row calls this after changing something server-side, so the read must be fresh.
  loadFresh();
}

/**
 * Re-read now, for a caller that just caused a notification: without it the person who triggered a
 * failure waits a whole poll interval to hear about their own action. A no-op with no bell mounted.
 */
export function refreshNotificationsNow(): void {
  if (subscribers.size === 0) return;
  loadFresh();
}

export interface NotificationsState {
  notifications: AppNotification[];
  /** Read before {@link markAllSeen}, which zeroes it. */
  unreadCount: number;
  documentStateFor: (
    notification: AppNotification,
  ) => NotificationDocumentState;
  markAllSeen: () => void;
  refresh: () => void;
}

export function useNotifications(): NotificationsState {
  const { notifications, documents, readThroughAt } = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getSnapshot,
  );

  // A resolved row leaves without dragging the rest back into unread. Unparseable counts as new.
  const unreadCount =
    readThroughAt === null
      ? notifications.length
      : notifications.filter((n) => !(orderedAt(n) <= readThroughAt)).length;

  return {
    notifications,
    unreadCount,
    documentStateFor: (notification) =>
      (notification.fileId ? documents[notification.fileId] : null) ??
      NO_DOCUMENT,
    markAllSeen,
    refresh,
  };
}
