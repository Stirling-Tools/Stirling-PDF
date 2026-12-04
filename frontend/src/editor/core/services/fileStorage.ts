/**
 * Stirling File Storage Service
 * Single-table architecture with typed query methods
 * Forces correct usage patterns through service API design
 */

import { FileId, BaseFileMetadata } from "@editor/types/file";
import { FolderId } from "@editor/types/folder";
import {
  StirlingFile,
  StirlingFileStub,
  createStirlingFile,
  type ClassificationConfidence,
} from "@editor/types/fileContext";
import {
  indexedDBManager,
  DATABASE_CONFIGS,
} from "@editor/services/indexedDBManager";
import { alert } from "@editor/components/toast";
import { readBlobSlice } from "@editor/utils/blobSlice";
import { detachedFile, markStoredBlob } from "@editor/utils/storedBlob";
import i18n from "i18next";
import { getPdfAccess } from "@editor/services/pdfAccessService";

/**
 * Storage record - single source of truth
 * Contains all data needed for both StirlingFile and StirlingFileStub
 */
const THUMBNAIL_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface StoredStirlingFileRecord extends BaseFileMetadata {
  // Blob since the large-file OOM fix (stored by reference, no JS-side copy);
  // ArrayBuffer records predate it and are still readable.
  data: ArrayBuffer | Blob;
  // Counts replacements of `data`, so a write prepared from an older read can tell
  // the bytes it copied are no longer the ones stored. Absent until the first one.
  bodyRevision?: number;
  fileId: FileId; // Matches runtime StirlingFile.fileId exactly
  quickKey: string; // Matches runtime StirlingFile.quickKey exactly
  thumbnail?: string;
  thumbnailStoredAt?: number; // Epoch ms - sliding 30-day TTL
  /** Encryption hint only; does not grant session access. */
  isEncrypted?: boolean;
  requiresOpeningPassword?: boolean;
  url?: string; // For compatibility with existing components
  // Disk path this file came from (desktop only). Persisted so the link to the
  // real file survives a reload - without it every restart drops to the stored copy.
  localFilePath?: string;
  // Size/mtime of the disk file when we last read it, so an external edit is
  // detectable without hashing. Only meaningful alongside localFilePath.
  diskSyncedSize?: number;
  diskSyncedModifiedMs?: number;
  // Disk path whose original is gone. Persisted so the "not on disk" state
  // survives a reload instead of dying with the toast.
  orphanedFilePath?: string;
  // Epoch ms of an unresolved disk-vs-unsaved-edits divergence.
  diskConflictAt?: number;
  // Epoch ms of the last pickup of an external edit.
  diskReloadedAt?: number;
  // In-app edits not yet written to localFilePath. Persisted because a reload
  // would otherwise forget them and let a disk re-read overwrite the user's work.
  isDirty?: boolean;
  // Cached classification labels — mirrors the stub field so the sidebar can
  // group by label without re-reading PDF bytes, and it survives versioning.
  // See StirlingFileStub.classificationLabels.
  classificationLabels?: string[];
  // See StirlingFileStub.classificationConfidence.
  classificationConfidence?: ClassificationConfidence;
  // See StirlingFileStub.classificationLocked. Persisted because the guarantee it
  // carries — that no policy reclassifies this file — has to outlive a reload.
  classificationLocked?: boolean;
}

export interface StorageStats {
  used: number;
  available: number;
  fileCount: number;
  quota?: number;
}

/**
 * Best-effort provenance for records persisted before `derivedFromTool`
 * existed. A version chain (a tool history, a version past the first, or a
 * parent) is unambiguously a tool output, so flag it. Legacy independent
 * artifacts (convert/split/merge) recorded none of that and are
 * indistinguishable from uploads in old data — they stay unflagged, which for
 * an enforcement feature is the safe default (enforce rather than silently
 * skip). New records always carry an explicit flag, so this only fires for
 * pre-existing files on first read after upgrade.
 */
export function legacyDerivedFromTool(
  record: StoredStirlingFileRecord,
): boolean | undefined {
  if ((record.toolHistory?.length ?? 0) > 0) return true;
  if ((record.versionNumber ?? 1) > 1) return true;
  if (record.parentFileId != null) return true;
  return undefined;
}

/**
 * Can't persist a Blob/File value, so a copy would work? WebKit reports
 * `UnknownError` ("Error preparing Blob/File data...") when it can't write the
 * blob's backing file; a refused structured clone is `DataCloneError`.
 * Narrow on purpose: retrying quota or duplicate-key failures would fail again
 * and hide the real cause.
 */
function isBlobValueRejection(error: unknown): boolean {
  const name = (error as DOMException | null)?.name;
  return name === "UnknownError" || name === "DataCloneError";
}

/** A write that never settled. WebKit can stall a Blob put instead of refusing it,
 *  and the upload awaits the write, so the file never opens. */
class StalledWriteError extends Error {
  override name = "StalledWriteError";
}

// Size-scaled so a legitimately slow write of a very large file is not cut off.
const WRITE_STALL_BASE_MS = 5000;
const WRITE_STALL_BYTES_PER_MS = 10_000;

function writeStallDeadlineMs(size: number): number {
  return WRITE_STALL_BASE_MS + Math.ceil(size / WRITE_STALL_BYTES_PER_MS);
}

/** This engine loses Blob values, remembered per browser: session-scoped, each
 *  reload re-decides optimistically and writes more files it will lose. */
const BLOB_VALUES_UNSUPPORTED_KEY = "stirling.indexeddb.blobValuesUnsupported";

function readBlobValuesSupported(): boolean {
  try {
    return localStorage.getItem(BLOB_VALUES_UNSUPPORTED_KEY) !== "true";
  } catch {
    // Storage unavailable (private mode): decide fresh each session.
    return true;
  }
}

function persistBlobValuesUnsupported(): void {
  try {
    localStorage.setItem(BLOB_VALUES_UNSUPPORTED_KEY, "true");
  } catch {
    // Storage unavailable: the session-scoped flag still degrades this session.
  }
}

/**
 * Whether maintenance writes (the thumbnail TTL bump) may re-read/re-write this
 * record. In WebKit, a `get` touching a blob-bodied record whose backing store is
 * damaged can HANG rather than error - and one pending request wedges the whole
 * object store: every later transaction, read or write, queues behind it forever.
 * That was the infinite "Loading files..." after a reload: the TTL bump's
 * transaction never completed, so nothing else on the store ever ran. On a
 * browser whose verdict is "blobs unsupported" the rewrite would be refused
 * anyway, so blob-bodied records are not worth the risk of touching at all.
 */
export function maintenanceMayRewrite(
  record: { data: ArrayBuffer | Blob },
  blobValuesSupported: boolean,
): boolean {
  return !(record.data instanceof Blob) || blobValuesSupported;
}

/**
 * True when a still-fresh thumbnail is past half its TTL and should be re-dated
 * so an active library does not expire it. Listings rewrite only the records
 * that cross the halfway mark, instead of every thumbnailed record per scan.
 */
export function shouldBumpThumbnailTtl(
  record: Pick<StoredStirlingFileRecord, "thumbnail" | "thumbnailStoredAt">,
  now: number = Date.now(),
): boolean {
  if (!record.thumbnail || !record.thumbnailStoredAt) return false;
  const age = now - record.thumbnailStoredAt;
  return age >= THUMBNAIL_TTL_MS / 2 && age < THUMBNAIL_TTL_MS;
}

/** WebKit loses backing stores for blobs it accepted, and only a real read shows
 *  it. One byte is enough: what fails is opening the store, not the length. */
async function blobReadFailure(
  data: Blob,
  signal?: AbortSignal,
): Promise<unknown> {
  try {
    await readBlobSlice(data, 0, 1, signal);
    return null;
  } catch (error) {
    return error ?? new Error("Reading a stored blob's bytes failed");
  }
}

/** Notified when a record's bytes are proven unreadable, so whoever is holding the
 *  file can drop it instead of rendering a document that never arrives. */
const unreadableListeners = new Set<(fileId: FileId) => void>();

export function onRecordUnreadable(
  listener: (fileId: FileId) => void,
): () => void {
  unreadableListeners.add(listener);
  return () => unreadableListeners.delete(listener);
}

/** The probe read itself can hang in WebKit, so anything that awaits it needs a
 *  deadline. Distinct from a failure: nothing was proven either way. */
const PROBE_UNANSWERED = { unanswered: true } as const;
const PROBE_DEADLINE_MS = 3000;

/** A listing audits every record it reads, and each audit reads through a stream
 *  that Chromium backs with a pipe the size of the blob, up to megabytes, however
 *  little is read. All at once, a library of a thousand files runs the page out of
 *  memory; a few at a time costs a few pipes. */
const AUDIT_CONCURRENCY = 4;

/**
 * Bytes for a record whose blob the engine will not store. Probes the backing store
 * first: WebKit can lose a File's handle and then never answer a read (see
 * {@link maintenanceMayRewrite}), which would hold every caller awaiting the write. A
 * plain timeout cannot help — it could not tell that apart from a legitimately slow read
 * of a very large file, which this app supports.
 */
export async function copyBlobBytes(source: Blob): Promise<ArrayBuffer> {
  const failure = await withProbeDeadline((signal) =>
    blobReadFailure(source, signal),
  );
  if (failure === PROBE_UNANSWERED) {
    throw new Error("Blob backing store did not answer a read probe");
  }
  if (failure) throw failure;
  return source.arrayBuffer();
}

/**
 * Runs `probe` with a signal that aborts at the deadline, and then waits for the
 * probe to stop: the stream it read through holds a blob-sized pipe until then,
 * and an audit slot is only free once that is released. The wait is bounded too,
 * since a read WebKit has lost may not answer the cancel either.
 */
async function withProbeDeadline<T>(
  probe: (signal: AbortSignal) => Promise<T>,
  deadlineMs = PROBE_DEADLINE_MS,
): Promise<T | typeof PROBE_UNANSWERED> {
  const controller = new AbortController();
  const running = probe(controller.signal);
  const outcome = await beforeDeadline(running, deadlineMs);
  if (outcome !== PROBE_UNANSWERED) return outcome;
  controller.abort();
  await beforeDeadline(running.catch(() => undefined));
  return PROBE_UNANSWERED;
}

function beforeDeadline<T>(
  promise: Promise<T>,
  deadlineMs = PROBE_DEADLINE_MS,
): Promise<T | typeof PROBE_UNANSWERED> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<typeof PROBE_UNANSWERED>((resolve) => {
      timer = setTimeout(() => resolve(PROBE_UNANSWERED), deadlineMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * The stored File itself when its identity fields still match the record.
 * Re-wrapping a stored blob can cost WebKit the backing handle, so a match is
 * handed back untouched.
 */
function storedFileMatching(record: StoredStirlingFileRecord): File | null {
  const { data } = record;
  return data instanceof File &&
    data.name === record.name &&
    data.type === record.type &&
    data.lastModified === record.lastModified
    ? data
    : null;
}

/**
 * The stored blob wearing the record's identity fields. A File built over it
 * could get the renderer killed (see storedBlob), and a copy would keep the
 * open waiting on a read WebKit can leave pending, so the fields are laid over
 * the stored object itself.
 */
function withRecordIdentity(
  record: StoredStirlingFileRecord,
  data: Blob,
): File {
  const identity = {
    name: record.name,
    type: record.type,
    lastModified: record.lastModified,
  };
  for (const [key, value] of Object.entries(identity)) {
    Object.defineProperty(data, key, {
      value,
      enumerable: true,
      configurable: true,
    });
  }
  return data as File;
}

/** Replace a record's bytes, advancing its body revision. */
function replaceBody(
  record: StoredStirlingFileRecord,
  data: ArrayBuffer | Blob,
): void {
  record.data = data;
  record.bodyRevision = (record.bodyRevision ?? 0) + 1;
}

/** Apply `mutate`, advancing the body revision when it replaced the bytes
 *  without doing so itself. False when `mutate` declined to write. */
function applyMutation(
  record: StoredStirlingFileRecord,
  mutate: (record: StoredStirlingFileRecord) => boolean | void,
): boolean {
  const { data, bodyRevision } = record;
  if (mutate(record) === false) return false;
  if (record.data !== data && record.bodyRevision === bodyRevision) {
    record.bodyRevision = (bodyRevision ?? 0) + 1;
  }
  return true;
}

/**
 * Settle on abort, for promises whose settle paths (a cursor tick, a request not
 * yet issued) never arrive. Call ONCE per transaction - there is one slot.
 */
function settleOnAbort(
  transaction: IDBTransaction,
  settle: (reason: Error) => void,
): void {
  transaction.onabort = () =>
    settle(
      transaction.error ??
        new Error("IndexedDB transaction aborted before it completed"),
    );
}

class FileStorageService {
  private readonly dbConfig = DATABASE_CONFIGS.FILES;
  private readonly storeName = "files";
  /** Whether this engine takes Blob/File values, which avoid copying multi-GB
   *  files into JS memory. Optimistic; a No outlives the session (see the key). */
  private blobValuesSupported = readBlobValuesSupported();
  /** Whether a stored blob's bytes have come back yet. Until they have, each
   *  store proves it: accepting the write is no evidence the bytes survived. */
  private blobReadbackVerified = false;
  /** Whether a Blob write has committed. Until one has, a stalled one is a refusal. */
  private blobWriteVerified = false;
  /** Ids whose TTL write failed. Without this the swallowed failure repeats a
   *  whole-file rewrite on every listing. Session-scoped on purpose. */
  private readonly unwritableRecords = new Set<FileId>();
  /** Ids already reported as unreadable, so one dead record is surfaced once
   *  rather than on every read of it. Session-scoped on purpose. */
  private readonly unreadableRecords = new Set<FileId>();
  /** Ids whose blob bytes this session has already audited (either way), so
   *  listings don't re-probe every record on every refresh. */
  private readonly auditedRecords = new Set<FileId>();
  /** Records waiting for one of the {@link AUDIT_CONCURRENCY} audit slots. */
  private readonly auditQueue: StoredStirlingFileRecord[] = [];
  private activeAudits = 0;

  /**
   * Get database connection using centralized manager
   */
  private async getDatabase(): Promise<IDBDatabase> {
    return indexedDBManager.openDatabase(this.dbConfig);
  }

  /** Returns thumbnail if within TTL, otherwise undefined. */
  private isThumbnailFresh(record: StoredStirlingFileRecord): boolean {
    // Legacy PDF previews predate encryption metadata and cannot prove the file is openable.
    if (
      record.isEncrypted === undefined &&
      (record.type === "application/pdf" || /\.pdf$/i.test(record.name))
    )
      return false;
    if (!record.thumbnail) return false;
    if (!record.thumbnailStoredAt) return false;
    return Date.now() - record.thumbnailStoredAt < THUMBNAIL_TTL_MS;
  }

  /** Fire-and-forget: bump thumbnailStoredAt (or clear expired thumbnail) for a set of ids. */
  private async bumpThumbnailTTL(ids: FileId[], clear = false): Promise<void> {
    const targets = ids.filter((id) => !this.unwritableRecords.has(id));
    if (targets.length === 0) return;
    const db = await this.getDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      const store = transaction.objectStore(this.storeName);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);

      // Issue all gets up front - each onsuccess creates a put before the
      // transaction can auto-commit, keeping it alive until all puts settle.
      targets.forEach((id) => {
        const req = store.get(id);
        req.onsuccess = () => {
          const record = req.result as StoredStirlingFileRecord | undefined;
          if (!record) return;
          if (clear) {
            record.thumbnail = undefined;
            record.thumbnailStoredAt = undefined;
          } else {
            record.thumbnailStoredAt = Date.now();
          }
          // One unwritable record must not take the batch with it: a rejected
          // put aborts the transaction the other queued gets are still using.
          try {
            const put = store.put(record);
            put.onerror = (event) => {
              // The write we just swallowed is the one that would have taken
              // this record out of the expiring set, so stop retrying it.
              this.unwritableRecords.add(id);
              this.noteBlobRefusal(put.error);
              console.warn(
                `[fileStorage] thumbnail TTL bump skipped for ${id}:`,
                put.error,
              );
              // Swallow it here so the failure doesn't abort the transaction.
              event.preventDefault();
              event.stopPropagation();
            };
          } catch (error) {
            this.unwritableRecords.add(id);
            console.warn(
              `[fileStorage] thumbnail TTL bump could not be issued for ${id}:`,
              error,
            );
          }
        };
        req.onerror = () => reject(req.error);
      });
    });
  }

  /**
   * Store a StirlingFile with its metadata from StirlingFileStub
   */
  async storeStirlingFile(
    stirlingFile: StirlingFile,
    stub: StirlingFileStub,
  ): Promise<void> {
    const db = await this.getDatabase();

    const record: StoredStirlingFileRecord = {
      id: stirlingFile.fileId,
      fileId: stirlingFile.fileId, // Explicit field for clarity
      quickKey: stirlingFile.quickKey,
      name: stirlingFile.name,
      type: stirlingFile.type,
      size: stirlingFile.size,
      lastModified: stirlingFile.lastModified,
      createdAt: stub.createdAt,
      lastOpenedAt: stub.lastOpenedAt,
      // Store the File (a Blob) itself: IndexedDB persists it by reference and
      // streams to disk, so multi-GB files never materialize in JS memory.
      // Engines that reject blob values fall back to a copy — see addFileRecord.
      data: this.blobValuesSupported
        ? stirlingFile
        : await copyBlobBytes(stirlingFile),
      thumbnail: stub.thumbnailUrl,
      thumbnailStoredAt: stub.thumbnailUrl ? Date.now() : undefined,
      isEncrypted:
        getPdfAccess(stirlingFile)?.encrypted ??
        stub.processedFile?.isEncrypted,
      requiresOpeningPassword:
        getPdfAccess(stirlingFile)?.requiresOpeningPassword ??
        stub.processedFile?.requiresOpeningPassword,
      localFilePath: stub.localFilePath,
      diskSyncedSize: stub.diskSyncedSize,
      diskSyncedModifiedMs: stub.diskSyncedModifiedMs,
      orphanedFilePath: stub.orphanedFilePath,
      diskConflictAt: stub.diskConflictAt,
      diskReloadedAt: stub.diskReloadedAt,
      isDirty: stub.isDirty,
      isLeaf: stub.isLeaf ?? true,
      remoteStorageId: stub.remoteStorageId,
      remoteStorageUpdatedAt: stub.remoteStorageUpdatedAt,
      remoteOwnerUsername: stub.remoteOwnerUsername,
      remoteOwnedByCurrentUser: stub.remoteOwnedByCurrentUser,
      remoteAccessRole: stub.remoteAccessRole,
      remoteSharedViaLink: stub.remoteSharedViaLink,
      remoteHasShareLinks: stub.remoteHasShareLinks,
      remoteShareToken: stub.remoteShareToken,
      cloudOrigin: stub.cloudOrigin,

      // History data from stub
      versionNumber: stub.versionNumber ?? 1,
      originalFileId: stub.originalFileId ?? stirlingFile.fileId,
      parentFileId: stub.parentFileId ?? undefined,
      toolHistory: stub.toolHistory ?? [],
      derivedFromTool: stub.derivedFromTool ?? false,
      sourceFileIds: stub.sourceFileIds,

      // Folder organisation (root when null)
      folderId: stub.folderId ?? null,

      // Cached classification, if already known (preserved across re-stores).
      classificationLabels: stub.classificationLabels,
      classificationConfidence: stub.classificationConfidence,
      classificationLocked: stub.classificationLocked,
    };

    const deadline = writeStallDeadlineMs(stirlingFile.size);
    try {
      const unproven = record.data instanceof Blob && !this.blobWriteVerified;
      await this.addFileRecord(db, record, unproven ? deadline : undefined);
    } catch (error) {
      // Recoverable: re-add as a copy. A refusal also stops offering blobs; a stall
      // may only be queueing, so it proves nothing about the engine.
      const stalled = error instanceof StalledWriteError;
      if (
        !(record.data instanceof Blob) ||
        (!stalled && !this.noteBlobRefusal(error))
      ) {
        throw error;
      }
      record.data = await copyBlobBytes(record.data);
      // A stall can leave the store wedged; never let the copy hold the upload.
      await this.addFileRecord(db, record, deadline);
      return;
    }
    if (record.data instanceof Blob) this.blobWriteVerified = true;

    // Committed is not retrievable. Prove the round-trip while the source File is
    // still in hand; after a reload there is nothing left to repair from.
    if (record.data instanceof Blob && !this.blobReadbackVerified) {
      await this.verifyStoredBlobReadable(db, record, stirlingFile);
    }
  }

  /** Read one stored blob back, rewriting the record from {@code source} if its
   *  bytes don't come with it. Runs until one round-trip succeeds. */
  private async verifyStoredBlobReadable(
    db: IDBDatabase,
    record: StoredStirlingFileRecord,
    source: File,
  ): Promise<void> {
    // A record we can't read back at all is the caller's problem, not the probe's.
    const stored = await this.readRecord(db, record.id).catch(() => undefined);
    const storedData = stored?.data;
    if (!(storedData instanceof Blob)) return;

    const failure = await withProbeDeadline((signal) =>
      blobReadFailure(storedData, signal),
    );
    if (!failure) {
      this.blobReadbackVerified = true;
      return;
    }
    if (failure === PROBE_UNANSWERED) {
      // Nothing proven, and an upload must never wait on a probe. Leave the record
      // as written; the read path reports it if the bytes really are gone.
      console.warn(
        `[fileStorage] readability probe for ${record.id} did not answer in ${PROBE_DEADLINE_MS}ms`,
      );
      return;
    }

    this.noteBlobUnreadable(failure);
    try {
      replaceBody(record, await source.arrayBuffer());
      await this.putRecord(db, record);
    } catch (error) {
      // The record is unusable either way, and the read path reports that to the
      // user. Don't turn a write that already committed into a failure.
      console.warn(
        `[fileStorage] could not rewrite ${record.id} as an in-memory copy:`,
        error,
      );
    }
  }

  /** Refused a Blob value? Stop offering blobs on this browser. Any write can flip
   *  this: WebKit refuses per-operation, not per-engine. */
  private noteBlobRefusal(error: unknown): boolean {
    if (!isBlobValueRejection(error)) return false;
    this.disableBlobValues(
      "IndexedDB rejected a Blob value; falling back to in-memory copies on this browser. " +
        "Very large files may now exhaust renderer memory.",
      error,
    );
    return true;
  }

  /** A stored blob whose bytes won't read back means blob values can't be trusted
   *  on this engine either, even though it accepted the write. */
  private noteBlobUnreadable(error: unknown): void {
    this.disableBlobValues(
      "IndexedDB accepted a Blob value but could not read its bytes back; " +
        "falling back to in-memory copies on this browser. " +
        "Very large files may now exhaust renderer memory.",
      error,
    );
  }

  private disableBlobValues(message: string, error: unknown): void {
    if (!this.blobValuesSupported) return;
    this.blobValuesSupported = false;
    persistBlobValuesUnsupported();
    console.warn(message, error);
  }

  /**
   * Audit a blob-backed record's bytes WITHOUT gating anything on the answer.
   * Awaiting this was a mistake: in Safari the probe read of a lost backing store
   * can stay pending forever, so it stalled every file open instead of the one
   * consumer that would have failed anyway.
   *
   * Two outcomes, both out of band:
   * - Bytes gone: mark + report, so the library shows "data lost" instead of a
   *   file that pretends to open.
   * - Bytes readable on a browser whose verdict is "blobs unsupported": RESCUE the
   *   record to an ArrayBuffer copy now, while the bytes still exist. Legacy blob
   *   records on WebKit are one engine hiccup away from being lost for good.
   */
  private reportIfUnreadable(record: StoredStirlingFileRecord): void {
    if (!(record.data instanceof Blob)) return;
    if (this.auditedRecords.has(record.id)) return;
    this.auditedRecords.add(record.id);
    this.auditQueue.push(record);
    this.drainAuditQueue();
  }

  private drainAuditQueue(): void {
    while (this.activeAudits < AUDIT_CONCURRENCY) {
      const record = this.auditQueue.shift();
      if (!record) return;
      this.activeAudits++;
      void this.auditRecord(record).finally(() => {
        this.activeAudits--;
        this.drainAuditQueue();
      });
    }
  }

  private async auditRecord(record: StoredStirlingFileRecord): Promise<void> {
    // Under a deadline so a read WebKit leaves pending gives its slot back.
    // Unanswered proves nothing, so it reports nothing.
    const failure = await withProbeDeadline((signal) =>
      blobReadFailure(record.data as Blob, signal),
    );
    if (failure === PROBE_UNANSWERED) return;
    if (!failure) {
      this.blobReadbackVerified = true;
      if (!this.blobValuesSupported) void this.rescueBlobRecord(record.id);
      return;
    }
    this.noteBlobUnreadable(failure);
    this.reportUnreadableRecord(record, failure);
  }

  /**
   * Rewrite one still-readable legacy blob record as an ArrayBuffer copy. Reads
   * the FULL bytes (the audit only proved the first one) and goes through
   * {@link updateRecord}'s read-modify-write so a concurrent metadata update
   * isn't clobbered by a stale snapshot. Bytes stored during the read are newer
   * than the copy, so the rescue then gives way.
   */
  private async rescueBlobRecord(fileId: FileId): Promise<void> {
    try {
      const db = await this.getDatabase();
      const record = await this.readRecord(db, fileId);
      if (!(record?.data instanceof Blob)) return;
      const { data, bodyRevision: revision } = record;
      // Every byte, not a one-byte probe: the deadline grows with the file.
      const bytes = await withProbeDeadline(
        () => data.arrayBuffer(),
        writeStallDeadlineMs(data.size),
      );
      if (bytes === PROBE_UNANSWERED || !(bytes instanceof ArrayBuffer)) return;
      const rescued = await this.updateRecord(fileId, (stored) => {
        if (stored.bodyRevision !== revision) return false;
        replaceBody(stored, bytes);
      });
      if (!rescued) return;
      console.info(
        `[fileStorage] rescued "${record.name}" (${fileId}) to an in-memory copy before this browser could lose its blob`,
      );
    } catch (error) {
      // Best-effort: a failed rescue leaves the record exactly as it was.
      console.warn(`[fileStorage] could not rescue ${fileId}:`, error);
    }
  }

  /** One console error and one toast per dead record: every consumer of the file
   *  hits the same record, and the user needs the reason once, not per reader. */
  private reportUnreadableRecord(
    record: StoredStirlingFileRecord,
    failure: unknown,
  ): void {
    if (this.unreadableRecords.has(record.id)) return;
    this.unreadableRecords.add(record.id);
    // Whoever is holding it needs to let go, or the viewer renders a document
    // whose bytes never arrive - a spinner with no terminal state.
    for (const listener of unreadableListeners) listener(record.id);
    console.error(
      `[fileStorage] stored data for "${record.name}" (${record.id}) cannot be read; ` +
        "the browser no longer has the blob's backing store",
      failure,
    );
    alert({
      alertType: "warning",
      title: i18n.t("fileStorage.unreadable.title", "File data is unavailable"),
      body: i18n.t(
        "fileStorage.unreadable.body",
        '"{{name}}" is saved in this browser but its contents can no longer be read. Upload the file again to keep working on it.',
        { name: record.name },
      ),
      privateBody: true,
      expandable: false,
      durationMs: 8000,
    });
  }

  /** Read-modify-write one record in one transaction, resolving on COMMIT. Split
   *  across two promises, the abort guard covers one and the other hangs. */
  private async updateRecord(
    fileId: FileId,
    mutate: (record: StoredStirlingFileRecord) => boolean | void,
  ): Promise<boolean> {
    const db = await this.getDatabase();
    try {
      return await this.readModifyWrite(db, fileId, mutate);
    } catch (error) {
      // The record we read back still carries its Blob body; retry as a copy.
      if (!this.noteBlobRefusal(error)) throw error;
      return await this.rewriteRecordAsCopy(db, fileId, mutate);
    }
  }

  /** {@link updateRecord}'s happy path: one transaction, resolve on commit. */
  private readModifyWrite(
    db: IDBDatabase,
    fileId: FileId,
    mutate: (record: StoredStirlingFileRecord) => boolean | void,
  ): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      let written = false;
      settleOnAbort(transaction, reject);
      transaction.onerror = () => reject(transaction.error);
      transaction.oncomplete = () => resolve(written);

      const store = transaction.objectStore(this.storeName);
      const getRequest = store.get(fileId);
      getRequest.onerror = () => reject(getRequest.error);
      getRequest.onsuccess = () => {
        const record = getRequest.result as
          | StoredStirlingFileRecord
          | undefined;
        // Nothing to write: let the empty transaction commit and report false.
        if (!record || !applyMutation(record, mutate)) return;
        written = true;
        store.put(record);
      };
    });
  }

  /** Recovery path: two transactions, because materializing the copy is async
   *  and a transaction cannot survive an await. Last-write-wins either way. */
  private async rewriteRecordAsCopy(
    db: IDBDatabase,
    fileId: FileId,
    mutate: (record: StoredStirlingFileRecord) => boolean | void,
  ): Promise<boolean> {
    const record = await this.readRecord(db, fileId);
    if (!record || !applyMutation(record, mutate)) return false;
    if (record.data instanceof Blob) {
      replaceBody(record, await record.data.arrayBuffer());
    }
    await this.putRecord(db, record);
    return true;
  }

  /** One record by id, in its own transaction. */
  private readRecord(
    db: IDBDatabase,
    fileId: FileId,
  ): Promise<StoredStirlingFileRecord | undefined> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readonly");
      settleOnAbort(transaction, reject);
      const request = transaction.objectStore(this.storeName).get(fileId);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const record = request.result as StoredStirlingFileRecord | undefined;
        if (record?.data instanceof Blob) markStoredBlob(record.data);
        resolve(record);
      };
    });
  }

  /** One `put`, resolving on commit. */
  private putRecord(
    db: IDBDatabase,
    record: StoredStirlingFileRecord,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      settleOnAbort(transaction, reject);
      transaction.onerror = () => reject(transaction.error);
      transaction.oncomplete = () => resolve();
      transaction.objectStore(this.storeName).put(record);
    });
  }

  /** Single `add` of a file record. Rejects with the underlying IDB error, or with
   *  {@link StalledWriteError} (aborting the write) if it outlives `deadlineMs`. */
  private addFileRecord(
    db: IDBDatabase,
    record: StoredStirlingFileRecord,
    deadlineMs?: number,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        finish();
      };
      try {
        // Verify store exists before creating transaction
        if (!db.objectStoreNames.contains(this.storeName)) {
          throw new Error(
            `Object store '${this.storeName}' not found. Available stores: ${Array.from(db.objectStoreNames).join(", ")}`,
          );
        }

        const transaction = db.transaction([this.storeName], "readwrite");
        settleOnAbort(transaction, (reason) => settle(() => reject(reason)));
        const store = transaction.objectStore(this.storeName);

        const request = store.add(record);

        request.onerror = () => settle(() => reject(request.error));
        // On commit: request success does not mean the record survived.
        transaction.oncomplete = () => settle(resolve);
        if (deadlineMs !== undefined) {
          timer = setTimeout(() => {
            reject(
              new StalledWriteError(`write unsettled after ${deadlineMs}ms`),
            );
            try {
              transaction.abort();
            } catch {
              // Already finished: nothing left to release.
            }
          }, deadlineMs);
        }
      } catch (error) {
        settle(() => reject(error));
      }
    });
  }

  /** Get StirlingFile with full data - for loading into workbench. Null covers
   *  both no such record and bytes gone; neither is a file callers can use. */
  async getStirlingFile(id: FileId): Promise<StirlingFile | null> {
    // Already proven unreadable this session: don't hand the same dead bytes to
    // another consumer that will spin on them. Session-scoped, so a reload retries.
    if (this.unreadableRecords.has(id)) return null;
    const db = await this.getDatabase();
    const record = await this.readRecord(db, id);
    if (!record) return null;
    // Reporting only, and NEVER awaited: WebKit can leave a read of a lost backing
    // store pending forever, and this is the path every file open goes through.
    this.reportIfUnreadable(record);

    // Convert to StirlingFile with preserved IDs
    return createStirlingFile(this.fileFromRecord(record), record.fileId, {
      bindSessionAccess: false,
    });
  }

  /** The File for a stored record. One whose name, type or date has drifted
   *  from its record (a rename) is also stored again under the current ones, so
   *  the next read matches. */
  private fileFromRecord(record: StoredStirlingFileRecord): File {
    const { data } = record;
    if (!(data instanceof Blob)) {
      return new File([data], record.name, {
        type: record.type,
        lastModified: record.lastModified,
      });
    }
    const matching = storedFileMatching(record);
    if (matching) return matching;
    void this.storeUnderRecordIdentity(record, data);
    return withRecordIdentity(record, data);
  }

  /** Out of band, like every probe on the open path: see reportIfUnreadable. */
  private async storeUnderRecordIdentity(
    record: StoredStirlingFileRecord,
    data: Blob,
  ): Promise<void> {
    // Bytes stored since this read are newer than the copy below.
    const revision = record.bodyRevision;
    try {
      // Unreadable or unanswered is reportIfUnreadable's to report.
      if (await withProbeDeadline((signal) => blobReadFailure(data, signal)))
        return;
      const renamed = await detachedFile(data, {
        name: record.name,
        type: record.type,
        lastModified: record.lastModified,
      });
      await this.updateRecord(record.id, (stored) => {
        if (stored.bodyRevision !== revision) return false;
        stored.data = renamed;
      });
    } catch (error) {
      console.warn(
        `[fileStorage] could not store ${record.id} under its current name:`,
        error,
      );
    }
  }

  /**
   * Get multiple StirlingFiles - for batch loading
   */
  async getStirlingFiles(ids: FileId[]): Promise<StirlingFile[]> {
    const results = await Promise.all(
      ids.map((id) => this.getStirlingFile(id)),
    );
    return results.filter((file): file is StirlingFile => file !== null);
  }

  /**
   * Get StirlingFileStub (metadata only) - for UI browsing
   */
  async getStirlingFileStub(id: FileId): Promise<StirlingFileStub | null> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(this.storeName);
      const request = store.get(id);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const record = request.result as StoredStirlingFileRecord | undefined;
        if (!record) {
          resolve(null);
          return;
        }

        // No per-id thumbnail TTL bump here - the bulk getAll/leaf paths
        // already keep TTL fresh, and bumping on every single-id read
        // generated a writable transaction per call (write amplification).
        // We still gate thumbnailUrl on freshness so stale thumbnails
        // don't leak through this read path.
        const fresh = this.isThumbnailFresh(record);
        // Out-of-band byte audit, so the library reflects lost data (and rescues
        // still-readable legacy blobs) instead of listing files that can't open.
        this.reportIfUnreadable(record);

        const stub: StirlingFileStub = {
          id: record.id,
          dataUnavailable: this.unreadableRecords.has(record.id) || undefined,
          name: record.name,
          type: record.type,
          size: record.size,
          lastModified: record.lastModified,
          quickKey: record.quickKey,
          thumbnailUrl: fresh ? record.thumbnail : undefined,
          processedFile:
            record.isEncrypted === undefined
              ? undefined
              : {
                  pages: [],
                  isEncrypted: record.isEncrypted,
                  requiresOpeningPassword: record.requiresOpeningPassword,
                },
          localFilePath: record.localFilePath,
          diskSyncedSize: record.diskSyncedSize,
          diskSyncedModifiedMs: record.diskSyncedModifiedMs,
          orphanedFilePath: record.orphanedFilePath,
          diskConflictAt: record.diskConflictAt,
          diskReloadedAt: record.diskReloadedAt,
          isDirty: record.isDirty,
          isLeaf: record.isLeaf,
          remoteStorageId: record.remoteStorageId,
          cloudOrigin: record.cloudOrigin,
          remoteStorageUpdatedAt: record.remoteStorageUpdatedAt,
          remoteOwnerUsername: record.remoteOwnerUsername,
          remoteOwnedByCurrentUser: record.remoteOwnedByCurrentUser,
          remoteAccessRole: record.remoteAccessRole,
          remoteSharedViaLink: record.remoteSharedViaLink,
          remoteHasShareLinks: record.remoteHasShareLinks,
          remoteShareToken: record.remoteShareToken,
          versionNumber: record.versionNumber,
          originalFileId: record.originalFileId,
          parentFileId: record.parentFileId,
          toolHistory: record.toolHistory,
          derivedFromTool:
            record.derivedFromTool ?? legacyDerivedFromTool(record),
          sourceFileIds: record.sourceFileIds,
          folderId: record.folderId ?? null,
          createdAt: record.createdAt || Date.now(),
          lastOpenedAt: record.lastOpenedAt,
          classificationLabels: record.classificationLabels,
          classificationConfidence: record.classificationConfidence,
          classificationLocked: record.classificationLocked,
        };

        resolve(stub);
      };
    });
  }

  /**
   * Get all StirlingFileStubs (metadata only) - for FileManager browsing
   */
  async getAllStirlingFileStubs(): Promise<StirlingFileStub[]> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(this.storeName);
      const request = store.openCursor();
      const stubs: StirlingFileStub[] = [];

      const tobump: FileId[] = [];
      const toexpire: FileId[] = [];

      request.onerror = () => reject(request.error);
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const record = cursor.value as StoredStirlingFileRecord;
          if (record && record.name && typeof record.size === "number") {
            const fresh = this.isThumbnailFresh(record);
            if (
              record.thumbnail &&
              maintenanceMayRewrite(record, this.blobValuesSupported)
            ) {
              if (shouldBumpThumbnailTtl(record)) tobump.push(record.id);
              else if (!fresh) toexpire.push(record.id);
            }
            this.reportIfUnreadable(record);
            stubs.push({
              id: record.id,
              dataUnavailable:
                this.unreadableRecords.has(record.id) || undefined,
              name: record.name,
              type: record.type,
              size: record.size,
              lastModified: record.lastModified,
              quickKey: record.quickKey,
              thumbnailUrl: fresh ? record.thumbnail : undefined,
              processedFile:
                record.isEncrypted === undefined
                  ? undefined
                  : {
                      pages: [],
                      isEncrypted: record.isEncrypted,
                      requiresOpeningPassword: record.requiresOpeningPassword,
                    },
              localFilePath: record.localFilePath,
              diskSyncedSize: record.diskSyncedSize,
              diskSyncedModifiedMs: record.diskSyncedModifiedMs,
              orphanedFilePath: record.orphanedFilePath,
              diskConflictAt: record.diskConflictAt,
              diskReloadedAt: record.diskReloadedAt,
              isDirty: record.isDirty,
              isLeaf: record.isLeaf,
              remoteStorageId: record.remoteStorageId,
              cloudOrigin: record.cloudOrigin,
              remoteStorageUpdatedAt: record.remoteStorageUpdatedAt,
              remoteOwnerUsername: record.remoteOwnerUsername,
              remoteOwnedByCurrentUser: record.remoteOwnedByCurrentUser,
              remoteAccessRole: record.remoteAccessRole,
              remoteSharedViaLink: record.remoteSharedViaLink,
              remoteHasShareLinks: record.remoteHasShareLinks,
              remoteShareToken: record.remoteShareToken,
              versionNumber: record.versionNumber || 1,
              originalFileId: record.originalFileId || record.id,
              parentFileId: record.parentFileId,
              toolHistory: record.toolHistory || [],
              derivedFromTool:
                record.derivedFromTool ?? legacyDerivedFromTool(record),
              sourceFileIds: record.sourceFileIds,
              folderId: record.folderId ?? null,
              createdAt: record.createdAt || Date.now(),
              lastOpenedAt: record.lastOpenedAt,
              classificationLabels: record.classificationLabels,
              classificationConfidence: record.classificationConfidence,
              classificationLocked: record.classificationLocked,
            });
          }
          cursor.continue();
        } else {
          // Only open the writeback transaction when there's something to do -
          // previously fired two empty transactions per refresh.
          if (tobump.length > 0) {
            void this.bumpThumbnailTTL(tobump).catch((e) =>
              console.warn("[fileStorage] thumbnail TTL bump failed", e),
            );
          }
          if (toexpire.length > 0) {
            void this.bumpThumbnailTTL(toexpire, true).catch((e) =>
              console.warn("[fileStorage] thumbnail expire failed", e),
            );
          }
          resolve(stubs);
        }
      };
    });
  }

  /**
   * Get all history stubs for a given original file ID.
   */
  async getHistoryChainStubs(
    originalFileId: FileId,
  ): Promise<StirlingFileStub[]> {
    const stubs = await this.getAllStirlingFileStubs();
    return stubs
      .filter((stub) => (stub.originalFileId || stub.id) === originalFileId)
      .sort((a, b) => (a.versionNumber || 1) - (b.versionNumber || 1));
  }

  /**
   * Get leaf StirlingFileStubs only - for unprocessed files
   */
  async getLeafStirlingFileStubs(): Promise<StirlingFileStub[]> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(this.storeName);
      const request = store.openCursor();
      const leafStubs: StirlingFileStub[] = [];
      const tobump: FileId[] = [];
      const toexpire: FileId[] = [];

      request.onerror = () => reject(request.error);
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const record = cursor.value as StoredStirlingFileRecord;
          // Only include leaf files (default to true if undefined)
          if (
            record &&
            record.name &&
            typeof record.size === "number" &&
            record.isLeaf !== false
          ) {
            const fresh = this.isThumbnailFresh(record);
            if (
              record.thumbnail &&
              maintenanceMayRewrite(record, this.blobValuesSupported)
            ) {
              if (shouldBumpThumbnailTtl(record)) tobump.push(record.id);
              else if (!fresh) toexpire.push(record.id);
            }
            this.reportIfUnreadable(record);
            leafStubs.push({
              id: record.id,
              dataUnavailable:
                this.unreadableRecords.has(record.id) || undefined,
              name: record.name,
              type: record.type,
              size: record.size,
              lastModified: record.lastModified,
              quickKey: record.quickKey,
              thumbnailUrl: fresh ? record.thumbnail : undefined,
              processedFile:
                record.isEncrypted === undefined
                  ? undefined
                  : {
                      pages: [],
                      isEncrypted: record.isEncrypted,
                      requiresOpeningPassword: record.requiresOpeningPassword,
                    },
              localFilePath: record.localFilePath,
              diskSyncedSize: record.diskSyncedSize,
              diskSyncedModifiedMs: record.diskSyncedModifiedMs,
              orphanedFilePath: record.orphanedFilePath,
              diskConflictAt: record.diskConflictAt,
              diskReloadedAt: record.diskReloadedAt,
              isDirty: record.isDirty,
              isLeaf: record.isLeaf,
              remoteStorageId: record.remoteStorageId,
              cloudOrigin: record.cloudOrigin,
              remoteStorageUpdatedAt: record.remoteStorageUpdatedAt,
              remoteOwnerUsername: record.remoteOwnerUsername,
              remoteOwnedByCurrentUser: record.remoteOwnedByCurrentUser,
              remoteAccessRole: record.remoteAccessRole,
              remoteSharedViaLink: record.remoteSharedViaLink,
              remoteHasShareLinks: record.remoteHasShareLinks,
              remoteShareToken: record.remoteShareToken,
              versionNumber: record.versionNumber || 1,
              originalFileId: record.originalFileId || record.id,
              parentFileId: record.parentFileId,
              toolHistory: record.toolHistory || [],
              derivedFromTool:
                record.derivedFromTool ?? legacyDerivedFromTool(record),
              sourceFileIds: record.sourceFileIds,
              folderId: record.folderId ?? null,
              createdAt: record.createdAt || Date.now(),
              lastOpenedAt: record.lastOpenedAt,
              classificationLabels: record.classificationLabels,
              classificationConfidence: record.classificationConfidence,
              classificationLocked: record.classificationLocked,
            });
          }
          cursor.continue();
        } else {
          if (tobump.length > 0) {
            void this.bumpThumbnailTTL(tobump).catch((e) =>
              console.warn("[fileStorage] thumbnail TTL bump failed", e),
            );
          }
          if (toexpire.length > 0) {
            void this.bumpThumbnailTTL(toexpire, true).catch((e) =>
              console.warn("[fileStorage] thumbnail expire failed", e),
            );
          }
          resolve(leafStubs);
        }
      };
    });
  }

  /**
   * Move one or more files into a folder (or to the root when folderId is null).
   * Returns the ids of records that were actually updated.
   */
  async moveFilesToFolder(
    fileIds: FileId[],
    folderId: FolderId | null,
  ): Promise<FileId[]> {
    if (fileIds.length === 0) return [];
    const db = await this.getDatabase();
    const updated: FileId[] = [];

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      const store = transaction.objectStore(this.storeName);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Move transaction aborted"));

      fileIds.forEach((id) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const record = request.result as StoredStirlingFileRecord | undefined;
          if (!record) return;
          record.folderId = folderId;
          store.put(record);
          updated.push(id);
        };
        request.onerror = () => reject(request.error);
      });
    });

    return updated;
  }

  /**
   * Clear the folderId for every file currently inside any of the given
   * folders. Used when a folder (or subtree) is deleted so the contents
   * fall back to the root rather than dangling against a missing folder.
   */
  async clearFolderForFiles(folderIds: FolderId[]): Promise<number> {
    if (folderIds.length === 0) return 0;
    const db = await this.getDatabase();
    let cleared = 0;

    // Use the `folderId` index (declared on the files store in
    // indexedDBManager DATABASE_CONFIGS) with one keyRange-bounded cursor
    // per folderId. The previous full-store openCursor() was O(total files);
    // this is O(files-in-affected-folders + folderIds.length). On users
    // with thousands of files and a single deleted folder this is a 100x+
    // win and keeps the UI responsive while the transaction runs.
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      const store = transaction.objectStore(this.storeName);
      const index = store.index("folderId");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(
          transaction.error ?? new Error("Clear folder transaction aborted"),
        );

      for (const folderId of folderIds) {
        const cursorRequest = index.openCursor(IDBKeyRange.only(folderId));
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = (event) => {
          const cursor = (event.target as IDBRequest)
            .result as IDBCursorWithValue | null;
          if (!cursor) return;
          const record = cursor.value as StoredStirlingFileRecord;
          record.folderId = null;
          cursor.update(record);
          cleared += 1;
          cursor.continue();
        };
      }
    });

    return cleared;
  }

  /**
   * Superseded versions that nothing else needs once {@code deleting} goes.
   *
   * Deleting a file removes one record; its older versions keep their full bytes
   * and are invisible (listings filter on isLeaf), so they accumulate forever.
   * Only for user-facing "delete this file" - deleting ONE version from the
   * history journey must leave the rest of the chain alone.
   */
  async orphanedAncestorIds(deleting: FileId[]): Promise<FileId[]> {
    if (deleting.length === 0) return [];
    const stubs = await this.getAllStirlingFileStubs();
    const byId = new Map(stubs.map((s) => [s.id as string, s]));
    const doomed = new Set(deleting.map(String));

    // Anything a surviving record descends from has to stay: split siblings
    // share a lineage, so one leaf's delete must not strip another's history.
    const keep = new Set<string>();
    for (const stub of stubs) {
      if (doomed.has(stub.id)) continue;
      let cursor = stub.parentFileId as string | undefined;
      while (cursor && !keep.has(cursor)) {
        keep.add(cursor);
        cursor = byId.get(cursor)?.parentFileId;
      }
    }

    const orphans: FileId[] = [];
    for (const id of deleting) {
      let cursor = byId.get(String(id))?.parentFileId as string | undefined;
      while (cursor) {
        if (!keep.has(cursor) && !doomed.has(cursor) && byId.has(cursor)) {
          doomed.add(cursor);
          orphans.push(cursor as FileId);
        }
        cursor = byId.get(cursor)?.parentFileId;
      }
    }
    return orphans;
  }

  /**
   * Delete StirlingFile - single operation, no sync issues
   */
  async deleteStirlingFile(id: FileId): Promise<void> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      // On commit, not on the request: callers refresh their list from storage as
      // soon as this resolves, and an aborted delete would put the row back.
      settleOnAbort(transaction, reject);
      transaction.onerror = () => reject(transaction.error);
      transaction.oncomplete = () => resolve();
      transaction.objectStore(this.storeName).delete(id);
    });
  }

  /**
   * Delete multiple StirlingFiles in a single transaction
   */
  async deleteMultipleStirlingFiles(ids: FileId[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      const store = transaction.objectStore(this.storeName);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Transaction aborted"));
      ids.forEach((id) => store.delete(id));
    });
  }

  /**
   * Update thumbnail for existing file
   */
  async updateThumbnail(
    id: FileId,
    thumbnail: string,
    isEncrypted?: boolean,
  ): Promise<boolean> {
    // Reports failure as `false` rather than rejecting; callers just need an answer.
    try {
      return await this.updateRecord(id, (record) => {
        record.thumbnail = thumbnail;
        record.thumbnailStoredAt = Date.now();
        if (isEncrypted !== undefined) record.isEncrypted = isEncrypted;
      });
    } catch (error) {
      console.error("Failed to update thumbnail:", error);
      return false;
    }
  }

  /**
   * Clear all stored files
   */
  async clearAll(): Promise<void> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], "readwrite");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(this.storeName);
      const request = store.clear();

      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });
  }

  /**
   * Get storage statistics
   */
  async getStorageStats(): Promise<StorageStats> {
    let used: number;
    let fileCount: number;
    let available = 0;
    let quota: number | undefined;

    try {
      // Get browser quota for context
      if ("storage" in navigator && "estimate" in navigator.storage) {
        const estimate = await navigator.storage.estimate();
        quota = estimate.quota;
        available = estimate.quota || 0;
      }

      // Calculate our actual IndexedDB usage from file metadata
      const stubs = await this.getAllStirlingFileStubs();
      used = stubs.reduce((total, stub) => total + (stub?.size || 0), 0);
      fileCount = stubs.length;

      // Adjust available space
      if (quota) {
        available = quota - used;
      }
    } catch (error) {
      console.warn("Could not get storage stats:", error);
      used = 0;
      fileCount = 0;
    }

    return {
      used,
      available,
      fileCount,
      quota,
    };
  }

  /**
   * Create blob URL for stored file data
   */
  async createBlobUrl(id: FileId): Promise<string | null> {
    try {
      const db = await this.getDatabase();
      const record = await this.readRecord(db, id);
      if (!record) return null;

      // Stored blobs are handed straight to createObjectURL — re-wrapping
      // one can cost WebKit the backing handle. See fileFromRecord.
      const blob =
        record.data instanceof Blob
          ? record.data
          : new Blob([record.data], { type: record.type });
      return URL.createObjectURL(blob);
    } catch (error) {
      console.warn(`Failed to create blob URL for ${id}:`, error);
      return null;
    }
  }

  /**
   * Mark a file as processed (no longer a leaf file)
   * Used when a file becomes input to a tool operation
   */
  async markFileAsProcessed(fileId: FileId): Promise<boolean> {
    try {
      return await this.updateRecord(fileId, (record) => {
        record.isLeaf = false;
      });
    } catch (error) {
      console.error("Failed to mark file as processed:", error);
      return false;
    }
  }

  /**
   * Persist output files as versions of their inputs: mark each input non-leaf (unless the
   * outputs are v1 originals, i.e. nothing was versioned) and store each output with its stub.
   * This is the durable half of {@link consumeFiles}, shared so a versioned result can be written
   * even when the input isn't in the active workspace (e.g. a policy run recovered after a reload).
   * Storage-only callers must bump the IndexedDB revision afterwards so the file views re-read;
   * {@link consumeFiles} instead updates workspace state via its dispatch.
   */
  async persistVersionedOutputs(
    inputFileIds: FileId[],
    outputStirlingFiles: StirlingFile[],
    outputStirlingFileStubs: StirlingFileStub[],
  ): Promise<void> {
    if (outputStirlingFiles.length !== outputStirlingFileStubs.length) {
      throw new Error(
        `Mismatch between output files (${outputStirlingFiles.length}) and stubs (${outputStirlingFileStubs.length})`,
      );
    }

    const allV1 = outputStirlingFileStubs.every(
      (stub) => stub.versionNumber === 1,
    );
    if (!allV1) {
      await Promise.all(
        inputFileIds.map((fileId) =>
          this.markFileAsProcessed(fileId).catch((error) => {
            // Best-effort: a missing/locked input shouldn't block storing the outputs.
            console.warn(`Failed to mark file ${fileId} as processed:`, error);
          }),
        ),
      );
    }

    await Promise.all(
      outputStirlingFiles.map((file, i) =>
        this.storeStirlingFile(file, outputStirlingFileStubs[i]).catch(
          (error) =>
            console.error(
              "Failed to persist output file to storage:",
              file.name,
              error,
            ),
        ),
      ),
    );
  }

  /**
   * Mark a file as leaf (opposite of markFileAsProcessed)
   * Used when promoting a file back to "recent" status
   */
  async markFileAsLeaf(fileId: FileId): Promise<boolean> {
    try {
      return await this.updateRecord(fileId, (record) => {
        record.isLeaf = true;
      });
    } catch (error) {
      console.error("Failed to mark file as leaf:", error);
      return false;
    }
  }

  /**
   * Update metadata fields for a stored file record.
   *
   * Returns `true` only once the write commits, never on the put's `onsuccess`.
   * {@link updateRecord} owns that guarantee for every write in this class.
   */
  async updateFileMetadata(
    fileId: FileId,
    updates: Partial<StoredStirlingFileRecord>,
  ): Promise<boolean> {
    try {
      return await this.updateRecord(fileId, (record) => {
        Object.assign(record, updates);
      });
    } catch (error) {
      console.error("Failed to update file metadata:", error);
      return false;
    }
  }
}

// Export singleton instance
export const fileStorage = new FileStorageService();

// Helper hook for React components
export function useFileStorage() {
  return fileStorage;
}
