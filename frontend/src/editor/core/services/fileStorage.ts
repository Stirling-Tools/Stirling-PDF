/**
 * Stirling File Storage Service
 *
 * A file is two rows under one id: its bytes, rewritten only as FILE_BYTES_STORE allows,
 * and its metadata, rewritten freely. FILE_BYTES_STORE says why they must stay apart.
 * Listings and metadata updates open only the metadata store, so they never touch a
 * stored Blob.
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
  FILE_BYTES_STORE,
  FILE_METADATA_STORE,
} from "@editor/services/indexedDBManager";
import { alert } from "@editor/components/toast";
import i18n from "i18next";
import { getPdfAccess } from "@editor/services/pdfAccessService";

const THUMBNAIL_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** A Blob is stored by reference with no JS-side copy, so multi-GB files fit. An
 *  ArrayBuffer is the fallback for browsers that cannot keep a Blob. */
export type StoredFileData = ArrayBuffer | Blob;

/** A row of FILE_BYTES_STORE. */
interface StoredFileBytes {
  id: FileId;
  data: StoredFileData;
}

/** A row of FILE_METADATA_STORE: all a StirlingFileStub needs, and what a StirlingFile
 *  needs besides its bytes. */
export interface StoredFileMetadata extends BaseFileMetadata {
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
  record: StoredFileMetadata,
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
 *  reload re-decides optimistically and writes more files it will lose.
 *  Versioned because an unversioned key may hold a verdict reached by writing a stored
 *  Blob back, which fails in WebKit even where storing one works. */
const BLOB_VALUES_UNSUPPORTED_KEY =
  "stirling.indexeddb.blobValuesUnsupported.v2";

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
 * True when a still-fresh thumbnail is past half its TTL and should be re-dated
 * so an active library does not expire it. Listings rewrite only the records
 * that cross the halfway mark, instead of every thumbnailed record per scan.
 */
export function shouldBumpThumbnailTtl(
  record: Pick<StoredFileMetadata, "thumbnail" | "thumbnailStoredAt">,
  now: number = Date.now(),
): boolean {
  if (!record.thumbnail || !record.thumbnailStoredAt) return false;
  const age = now - record.thumbnailStoredAt;
  return age >= THUMBNAIL_TTL_MS / 2 && age < THUMBNAIL_TTL_MS;
}

/** WebKit loses backing stores for blobs it accepted, and only a real read shows
 *  it. One byte is enough: what fails is opening the store, not the length. */
async function blobReadFailure(data: Blob): Promise<unknown> {
  try {
    await data.slice(0, 1).arrayBuffer();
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

/** Notified when a record reported through {@link onRecordUnreadable} has had its bytes
 *  replaced and can be opened again. */
const recoveredListeners = new Set<(fileId: FileId) => void>();

export function onRecordRecovered(
  listener: (fileId: FileId) => void,
): () => void {
  recoveredListeners.add(listener);
  return () => recoveredListeners.delete(listener);
}

/** The probe read itself can hang in WebKit, so anything that awaits it needs a
 *  deadline. Distinct from a failure: nothing was proven either way. */
const PROBE_UNANSWERED = { unanswered: true } as const;
const PROBE_DEADLINE_MS = 3000;

/**
 * Bytes for a record whose blob the engine will not store. Probes the backing store
 * first: WebKit can lose a File's handle and then never answer a read, which would hold
 * every caller awaiting the write. A plain timeout cannot help: it could not tell that
 * apart from a legitimately slow read of a very large file, which this app supports.
 */
export async function copyBlobBytes(source: Blob): Promise<ArrayBuffer> {
  const failure = await withProbeDeadline(blobReadFailure(source));
  if (failure === PROBE_UNANSWERED) {
    throw new Error("Blob backing store did not answer a read probe");
  }
  if (failure) throw failure;
  return source.arrayBuffer();
}

function withProbeDeadline(
  probe: Promise<unknown>,
): Promise<unknown | typeof PROBE_UNANSWERED> {
  return Promise.race([
    probe,
    new Promise<typeof PROBE_UNANSWERED>((resolve) =>
      setTimeout(() => resolve(PROBE_UNANSWERED), PROBE_DEADLINE_MS),
    ),
  ]);
}

/**
 * The File for a stored record. Re-wrapping a stored blob can cost WebKit the
 * backing handle, so hand it back untouched when its identity fields match.
 */
function fileFromStored(
  metadata: StoredFileMetadata,
  data: StoredFileData,
): File {
  if (
    data instanceof File &&
    data.name === metadata.name &&
    data.type === metadata.type &&
    data.lastModified === metadata.lastModified
  ) {
    return data;
  }
  return new File([data], metadata.name, {
    type: metadata.type,
    lastModified: metadata.lastModified,
  });
}

/**
 * Settle on abort, for promises whose settle paths (a cursor tick, a request not
 * yet issued) never arrive. Call ONCE per transaction - there is one slot.
 *
 * A failed request aborts its transaction, so this covers request errors too. Don't
 * reject from `transaction.onerror` as well: it fires first, while `transaction.error`
 * is still null, and the cause is lost.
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
  /** Whether this engine takes Blob/File values, which avoid copying multi-GB
   *  files into JS memory. Optimistic; a No outlives the session (see the key). */
  private blobValuesSupported = readBlobValuesSupported();
  /** Whether a stored blob's bytes have come back yet. Until they have, each
   *  store proves it: accepting the write is no evidence the bytes survived. */
  private blobReadbackVerified = false;
  /** Whether a Blob write has committed. Until one has, a stalled one is a refusal. */
  private blobWriteVerified = false;
  /** Ids already reported as unreadable, so one dead record is surfaced once
   *  rather than on every read of it. Session-scoped on purpose. */
  private readonly unreadableRecords = new Set<FileId>();
  /** The audit each id last had this session, so repeat opens don't probe again and a
   *  late verdict counts only for the bytes it tested. Null while
   *  {@link replaceFileContents} is swapping them, when no audit is worth starting.
   *  Holds a token, not the Blob, which would keep a deleted file's bytes alive. */
  private readonly audits = new Map<FileId, symbol | null>();

  /**
   * Get database connection using centralized manager
   */
  private async getDatabase(): Promise<IDBDatabase> {
    return indexedDBManager.openDatabase(this.dbConfig);
  }

  /** Returns thumbnail if within TTL, otherwise undefined. */
  private isThumbnailFresh(record: StoredFileMetadata): boolean {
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
    const db = await this.getDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(FILE_METADATA_STORE, "readwrite");
      const store = transaction.objectStore(FILE_METADATA_STORE);
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();

      // Issue all gets up front - each onsuccess creates a put before the
      // transaction can auto-commit, keeping it alive until all puts settle.
      ids.forEach((id) => {
        const req = store.get(id);
        req.onsuccess = () => {
          const record = req.result as StoredFileMetadata | undefined;
          if (!record) return;
          if (clear) {
            record.thumbnail = undefined;
            record.thumbnailStoredAt = undefined;
          } else {
            record.thumbnailStoredAt = Date.now();
          }
          store.put(record);
        };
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

    const metadata: StoredFileMetadata = {
      id: stirlingFile.fileId,
      fileId: stirlingFile.fileId, // Explicit field for clarity
      quickKey: stirlingFile.quickKey,
      name: stirlingFile.name,
      type: stirlingFile.type,
      size: stirlingFile.size,
      lastModified: stirlingFile.lastModified,
      createdAt: stub.createdAt,
      lastOpenedAt: stub.lastOpenedAt,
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

    // Store the File (a Blob) itself: IndexedDB persists it by reference and
    // streams to disk, so multi-GB files never materialize in JS memory.
    const data: StoredFileData = this.blobValuesSupported
      ? stirlingFile
      : await copyBlobBytes(stirlingFile);

    const deadline = writeStallDeadlineMs(stirlingFile.size);
    try {
      const unproven = data instanceof Blob && !this.blobWriteVerified;
      await this.addFile(db, metadata, data, unproven ? deadline : undefined);
    } catch (error) {
      // Recoverable: re-add as a copy. A refusal also stops offering blobs; a stall
      // may only be queueing, so it proves nothing about the engine.
      const stalled = error instanceof StalledWriteError;
      if (
        !(data instanceof Blob) ||
        (!stalled && !this.noteBlobRefusal(error))
      ) {
        throw error;
      }
      const copy = await copyBlobBytes(data);
      // A stall can leave the store wedged; never let the copy hold the upload.
      await this.addFile(db, metadata, copy, deadline);
      return;
    }
    if (!(data instanceof Blob)) return;
    this.blobWriteVerified = true;

    // Committed is not retrievable. Prove the round-trip while the source File is
    // still in hand; after a reload there is nothing left to repair from.
    if (!this.blobReadbackVerified) {
      await this.verifyStoredBlobReadable(db, metadata.id, stirlingFile);
    }
  }

  /** Read one stored blob back, replacing it with a copy of {@code source} if its
   *  bytes don't come with it. Runs until one round-trip succeeds. */
  private async verifyStoredBlobReadable(
    db: IDBDatabase,
    id: FileId,
    source: File,
  ): Promise<void> {
    // A row we can't read back at all is the caller's problem, not the probe's.
    const stored = await this.readBytes(db, id).catch(() => undefined);
    if (!(stored instanceof Blob)) return;

    const failure = await withProbeDeadline(blobReadFailure(stored));
    if (!failure) {
      this.blobReadbackVerified = true;
      return;
    }
    if (failure === PROBE_UNANSWERED) {
      // Nothing proven, and an upload must never wait on a probe. Leave the row
      // as written; the read path reports it if the bytes really are gone.
      console.warn(
        `[fileStorage] readability probe for ${id} did not answer in ${PROBE_DEADLINE_MS}ms`,
      );
      return;
    }

    this.noteBlobUnreadable(failure);
    try {
      await this.replaceBytes(db, id, await source.arrayBuffer());
    } catch (error) {
      // The file is unusable either way, and the read path reports that to the
      // user. Don't turn a write that already committed into a failure.
      console.warn(
        `[fileStorage] could not rewrite ${id} as an in-memory copy:`,
        error,
      );
    }
  }

  /** Refused a Blob value? Stop offering blobs on this browser. Any upload can flip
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
   * Audit a blob-backed file's bytes WITHOUT gating anything on the answer.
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
  private reportIfUnreadable(
    metadata: StoredFileMetadata,
    data: StoredFileData,
  ): void {
    if (!(data instanceof Blob)) return;
    if (this.audits.has(metadata.id)) return;
    const audit = Symbol();
    this.audits.set(metadata.id, audit);
    void blobReadFailure(data).then((failure) => {
      if (!failure) {
        this.blobReadbackVerified = true;
        if (!this.blobValuesSupported) void this.rescueBlob(metadata);
        return;
      }
      this.noteBlobUnreadable(failure);
      if (this.audits.get(metadata.id) !== audit) return;
      this.reportUnreadableRecord(metadata, failure);
    });
  }

  /** Replace one still-readable legacy blob with an ArrayBuffer copy. Reads the FULL
   *  bytes; the audit only proved the first one. */
  private async rescueBlob({ id, name }: StoredFileMetadata): Promise<void> {
    try {
      const db = await this.getDatabase();
      const stored = await this.readBytes(db, id);
      if (!(stored instanceof Blob)) return;
      const bytes = await withProbeDeadline(stored.arrayBuffer());
      if (bytes === PROBE_UNANSWERED || !(bytes instanceof ArrayBuffer)) return;
      await this.replaceBytes(db, id, bytes);
      console.info(
        `[fileStorage] rescued "${name}" (${id}) to an in-memory copy before this browser could lose its blob`,
      );
    } catch (error) {
      // Best-effort: a failed rescue leaves the stored blob exactly as it was.
      console.warn(`[fileStorage] could not rescue ${id}:`, error);
    }
  }

  /** One console error and one toast per dead record: every consumer of the file
   *  hits the same record, and the user needs the reason once, not per reader. */
  private reportUnreadableRecord(
    record: StoredFileMetadata,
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

  /** Read-modify-write one file's metadata in one transaction, along with its bytes when
   *  `contents` is given. Resolves on COMMIT, with false when there was nothing to write. */
  private async updateMetadata(
    fileId: FileId,
    mutate: (record: StoredFileMetadata) => boolean | void,
    contents?: ArrayBuffer,
  ): Promise<boolean> {
    const db = await this.getDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        contents
          ? [FILE_BYTES_STORE, FILE_METADATA_STORE]
          : FILE_METADATA_STORE,
        "readwrite",
      );
      let written = false;
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve(written);

      const store = transaction.objectStore(FILE_METADATA_STORE);
      const getRequest = store.get(fileId);
      getRequest.onerror = () => reject(getRequest.error);
      getRequest.onsuccess = () => {
        const record = getRequest.result as StoredFileMetadata | undefined;
        // Nothing to write: let the empty transaction commit and report false.
        if (!record || mutate(record) === false) return;
        written = true;
        store.put(record);
        if (contents) {
          const row: StoredFileBytes = { id: fileId, data: contents };
          transaction.objectStore(FILE_BYTES_STORE).put(row);
        }
      };
    });
  }

  /** One file's metadata and bytes, from one transaction so they cannot disagree. */
  private readFile(
    db: IDBDatabase,
    id: FileId,
  ): Promise<{ metadata: StoredFileMetadata; data: StoredFileData } | null> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        [FILE_METADATA_STORE, FILE_BYTES_STORE],
        "readonly",
      );
      settleOnAbort(transaction, reject);
      const metadataRequest = transaction
        .objectStore(FILE_METADATA_STORE)
        .get(id) as IDBRequest<StoredFileMetadata | undefined>;
      const bytesRequest = transaction
        .objectStore(FILE_BYTES_STORE)
        .get(id) as IDBRequest<StoredFileBytes | undefined>;
      // Requests answer in the order they were issued, so the metadata is in by now.
      bytesRequest.onsuccess = () => {
        const metadata = metadataRequest.result;
        const bytes = bytesRequest.result;
        resolve(metadata && bytes ? { metadata, data: bytes.data } : null);
      };
    });
  }

  private readBytes(
    db: IDBDatabase,
    id: FileId,
  ): Promise<StoredFileData | undefined> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(FILE_BYTES_STORE, "readonly");
      settleOnAbort(transaction, reject);
      const request = transaction
        .objectStore(FILE_BYTES_STORE)
        .get(id) as IDBRequest<StoredFileBytes | undefined>;
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result?.data);
    });
  }

  /**
   * Swap a stored blob for an in-memory copy of it. Does nothing if the file was deleted
   * meanwhile, which would leave bytes that no listing shows, or if the row already holds
   * a copy: {@link replaceFileContents} may have written it, and `data` is then stale.
   */
  private replaceBytes(
    db: IDBDatabase,
    id: FileId,
    data: ArrayBuffer,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(FILE_BYTES_STORE, "readwrite");
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();
      const store = transaction.objectStore(FILE_BYTES_STORE);
      const existing = store.get(id) as IDBRequest<StoredFileBytes | undefined>;
      existing.onsuccess = () => {
        const current = existing.result;
        if (!current || "byteLength" in current.data) return;
        const row: StoredFileBytes = { id, data };
        store.put(row);
      };
    });
  }

  /** Add a file's two rows together. Rejects with the underlying IDB error, or with
   *  {@link StalledWriteError} (aborting the write) if it outlives `deadlineMs`. */
  private addFile(
    db: IDBDatabase,
    metadata: StoredFileMetadata,
    data: StoredFileData,
    deadlineMs?: number,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        finish();
      };
      try {
        const transaction = db.transaction(
          [FILE_BYTES_STORE, FILE_METADATA_STORE],
          "readwrite",
        );
        settleOnAbort(transaction, (reason) => settle(() => reject(reason)));

        const row: StoredFileBytes = { id: metadata.id, data };
        const request = transaction.objectStore(FILE_BYTES_STORE).add(row);
        // From the request, not the abort: the caller decides by this error's name
        // whether a copy is worth trying.
        request.onerror = () => settle(() => reject(request.error));
        transaction.objectStore(FILE_METADATA_STORE).add(metadata);

        // On commit: request success does not mean the rows survived.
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
    const stored = await this.readFile(db, id);
    if (!stored) return null;
    const { metadata, data } = stored;
    // Reporting only, and NEVER awaited: WebKit can leave a read of a lost backing
    // store pending forever, and this is the path every file open goes through.
    this.reportIfUnreadable(metadata, data);

    // Convert to StirlingFile with preserved IDs
    return createStirlingFile(fileFromStored(metadata, data), metadata.fileId, {
      bindSessionAccess: false,
    });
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
      const transaction = db.transaction(FILE_METADATA_STORE, "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(FILE_METADATA_STORE);
      const request = store.get(id);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const record = request.result as StoredFileMetadata | undefined;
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
      const transaction = db.transaction(FILE_METADATA_STORE, "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(FILE_METADATA_STORE);
      const request = store.openCursor();
      const stubs: StirlingFileStub[] = [];

      const tobump: FileId[] = [];
      const toexpire: FileId[] = [];

      request.onerror = () => reject(request.error);
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const record = cursor.value as StoredFileMetadata;
          if (record && record.name && typeof record.size === "number") {
            const fresh = this.isThumbnailFresh(record);
            if (record.thumbnail) {
              if (shouldBumpThumbnailTtl(record)) tobump.push(record.id);
              else if (!fresh) toexpire.push(record.id);
            }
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
      const transaction = db.transaction(FILE_METADATA_STORE, "readonly");
      settleOnAbort(transaction, reject);
      const store = transaction.objectStore(FILE_METADATA_STORE);
      const request = store.openCursor();
      const leafStubs: StirlingFileStub[] = [];
      const tobump: FileId[] = [];
      const toexpire: FileId[] = [];

      request.onerror = () => reject(request.error);
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const record = cursor.value as StoredFileMetadata;
          // Only include leaf files (default to true if undefined)
          if (
            record &&
            record.name &&
            typeof record.size === "number" &&
            record.isLeaf !== false
          ) {
            const fresh = this.isThumbnailFresh(record);
            if (record.thumbnail) {
              if (shouldBumpThumbnailTtl(record)) tobump.push(record.id);
              else if (!fresh) toexpire.push(record.id);
            }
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
      const transaction = db.transaction(FILE_METADATA_STORE, "readwrite");
      const store = transaction.objectStore(FILE_METADATA_STORE);
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();

      fileIds.forEach((id) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const record = request.result as StoredFileMetadata | undefined;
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

    // Use the `folderId` index (declared on the metadata store in
    // indexedDBManager DATABASE_CONFIGS) with one keyRange-bounded cursor
    // per folderId. The previous full-store openCursor() was O(total files);
    // this is O(files-in-affected-folders + folderIds.length). On users
    // with thousands of files and a single deleted folder this is a 100x+
    // win and keeps the UI responsive while the transaction runs.
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(FILE_METADATA_STORE, "readwrite");
      const store = transaction.objectStore(FILE_METADATA_STORE);
      const index = store.index("folderId");
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();

      for (const folderId of folderIds) {
        const cursorRequest = index.openCursor(IDBKeyRange.only(folderId));
        cursorRequest.onerror = () => reject(cursorRequest.error);
        cursorRequest.onsuccess = (event) => {
          const cursor = (event.target as IDBRequest)
            .result as IDBCursorWithValue | null;
          if (!cursor) return;
          const record = cursor.value as StoredFileMetadata;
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
   * history journey must leave the rest of the chain alone. Versions in
   * {@code keeping}, such as open ones, stay along with their own history.
   */
  async orphanedAncestorIds(
    deleting: FileId[],
    keeping: ReadonlySet<string> = new Set(),
  ): Promise<FileId[]> {
    if (deleting.length === 0) return [];
    const stubs = await this.getAllStirlingFileStubs();
    const byId = new Map(stubs.map((s) => [s.id as string, s]));
    const doomed = new Set(deleting.map(String));

    const candidates: string[] = [];
    for (const id of deleting) {
      let cursor = byId.get(String(id))?.parentFileId as string | undefined;
      while (
        cursor &&
        byId.has(cursor) &&
        !doomed.has(cursor) &&
        !keeping.has(cursor)
      ) {
        doomed.add(cursor);
        candidates.push(cursor);
        cursor = byId.get(cursor)?.parentFileId;
      }
    }

    // Anything a surviving record descends from has to stay: split siblings
    // share a lineage, so one leaf's delete must not strip another's history.
    // The candidates themselves don't count as survivors, or each superseded
    // version would hold on to the one before it.
    const keep = new Set<string>();
    for (const stub of stubs) {
      if (doomed.has(stub.id)) continue;
      let cursor = stub.parentFileId as string | undefined;
      while (cursor && !keep.has(cursor)) {
        keep.add(cursor);
        cursor = byId.get(cursor)?.parentFileId;
      }
    }

    return candidates.filter((id) => !keep.has(id)) as FileId[];
  }

  /**
   * Delete StirlingFile - single operation, no sync issues
   */
  async deleteStirlingFile(id: FileId): Promise<void> {
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const stores = [FILE_BYTES_STORE, FILE_METADATA_STORE];
      const transaction = db.transaction(stores, "readwrite");
      // On commit, not on the request: callers refresh their list from storage as
      // soon as this resolves, and an aborted delete would put the row back.
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();
      for (const name of stores) transaction.objectStore(name).delete(id);
    });
  }

  /**
   * Delete multiple StirlingFiles in a single transaction
   */
  async deleteMultipleStirlingFiles(ids: FileId[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.getDatabase();

    return new Promise((resolve, reject) => {
      const stores = [FILE_BYTES_STORE, FILE_METADATA_STORE];
      const transaction = db.transaction(stores, "readwrite");
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();
      for (const name of stores) {
        const store = transaction.objectStore(name);
        ids.forEach((id) => store.delete(id));
      }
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
      return await this.updateMetadata(id, (record) => {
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
      const stores = [FILE_BYTES_STORE, FILE_METADATA_STORE];
      const transaction = db.transaction(stores, "readwrite");
      settleOnAbort(transaction, reject);
      transaction.oncomplete = () => resolve();
      for (const name of stores) transaction.objectStore(name).clear();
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
      const stored = await this.readFile(db, id);
      if (!stored) return null;
      const { metadata, data } = stored;

      // Stored blobs are handed straight to createObjectURL — re-wrapping
      // one can cost WebKit the backing handle. See fileFromStored.
      const blob =
        data instanceof Blob ? data : new Blob([data], { type: metadata.type });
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
      return await this.updateMetadata(fileId, (record) => {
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
      return await this.updateMetadata(fileId, (record) => {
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
   * {@link updateMetadata} owns that guarantee for every write in this class.
   */
  async updateFileMetadata(
    fileId: FileId,
    updates: Partial<StoredFileMetadata>,
  ): Promise<boolean> {
    try {
      return await this.updateMetadata(fileId, (record) => {
        Object.assign(record, updates);
      });
    } catch (error) {
      console.error("Failed to update file metadata:", error);
      return false;
    }
  }

  /**
   * Replace a stored file's contents, with the metadata that describes them, in one
   * transaction. `updates` must carry every field derived from the bytes (size, quickKey,
   * thumbnail). Takes an ArrayBuffer because FILE_BYTES_STORE rows may only be rewritten
   * as one.
   *
   * Returns `true` only once the write commits; `false` leaves the old file intact.
   */
  async replaceFileContents(
    fileId: FileId,
    contents: ArrayBuffer,
    updates: Partial<StoredFileMetadata>,
  ): Promise<boolean> {
    // An audit of the old bytes can fail long after this commits, and would report the
    // new ones lost.
    this.audits.set(fileId, null);
    try {
      const replaced = await this.updateMetadata(
        fileId,
        (record) => {
          Object.assign(record, updates);
        },
        contents,
      );
      // A verdict on the old bytes must not block reads of the new ones.
      if (replaced && this.unreadableRecords.delete(fileId)) {
        for (const listener of recoveredListeners) listener(fileId);
      }
      return replaced;
    } catch (error) {
      console.error("Failed to replace file contents:", error);
      return false;
    } finally {
      // If the write failed, the next open has to audit the old bytes again.
      this.audits.delete(fileId);
    }
  }
}

// Export singleton instance
export const fileStorage = new FileStorageService();

// Helper hook for React components
export function useFileStorage() {
  return fileStorage;
}
