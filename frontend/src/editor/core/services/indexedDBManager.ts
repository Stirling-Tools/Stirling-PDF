/**
 * Centralized IndexedDB Manager
 * Handles all database initialization, schema management, and migrations
 * Prevents race conditions and duplicate schema upgrades
 */

export interface DatabaseConfig {
  name: string;
  version: number;
  stores: {
    name: string;
    keyPath?: string | string[];
    autoIncrement?: boolean;
    indexes?: {
      name: string;
      keyPath: string | string[];
      unique: boolean;
    }[];
  }[];
}

/** How long to wait out another connection before failing an open with something
 *  the user can act on. Rejecting does NOT cancel the request, so a connection
 *  that arrives later is closed rather than held. */
const BLOCKED_GRACE_MS = 5000;

class IndexedDBManager {
  private static instance: IndexedDBManager;
  private databases = new Map<string, IDBDatabase>();
  private initPromises = new Map<string, Promise<IDBDatabase>>();

  private constructor() {}

  static getInstance(): IndexedDBManager {
    if (!IndexedDBManager.instance) {
      IndexedDBManager.instance = new IndexedDBManager();
    }
    return IndexedDBManager.instance;
  }

  /**
   * Open or get existing database connection
   */
  async openDatabase(config: DatabaseConfig): Promise<IDBDatabase> {
    const existingDb = this.databases.get(config.name);
    if (existingDb) {
      return existingDb;
    }

    const existingPromise = this.initPromises.get(config.name);
    if (existingPromise) {
      return existingPromise;
    }

    // Registered BEFORE anything async. A map written after a yield point can't
    // dedupe callers racing into it in the same tick, so every context that opened
    // this database during boot got its own connection - and per spec only the
    // FIRST request ever receives `blocked`, leaving the rest waiting on an event
    // that never comes.
    const initPromise = this.openWithRecovery(config);
    this.initPromises.set(config.name, initPromise);

    try {
      const db = await initPromise;
      this.databases.set(config.name, db);
      return db;
    } catch (error) {
      this.initPromises.delete(config.name);
      throw error;
    }
  }

  /** The v6/v7 wipe, kept off {@link openDatabase}'s synchronous registration path. */
  private async openWithRecovery(config: DatabaseConfig): Promise<IDBDatabase> {
    // SaaS lineage shipped a v6 and a v7 of stirling-pdf-files whose
    // upgrade paths corrupted records (separate cursor walks racing in
    // one versionchange transaction). The SaaS build wipes those
    // databases on open to get users unstuck; we carry the wipe forward
    // here so any SaaS browser that hadn't reopened the app since then
    // gets a clean v9 install instead of trying to migrate corrupt data.
    // Affected users have already lost their files - this is just the
    // recovery path they were already on.
    if (config.name === "stirling-pdf-files") {
      const existingVersion = await this.getDatabaseVersion(config.name);
      if (existingVersion === 6 || existingVersion === 7) {
        console.warn(
          `Deleting corrupt SaaS v${existingVersion} ${config.name} database. Files will be lost but the app will work.`,
        );
        await this.deleteDatabase(config.name);
      }
    }
    return this.performDatabaseInit(config);
  }

  private performDatabaseInit(config: DatabaseConfig): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      console.log(`Opening IndexedDB: ${config.name} v${config.version}`);
      const request = indexedDB.open(config.name, config.version);

      // A blocked upgrade fires `blocked` and then NOTHING - no success, no error -
      // until the other connection goes away. Unguarded, the promise never settles
      // and every awaiting caller hangs with nothing in the console.
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | undefined;

      request.onblocked = () => {
        console.warn(
          `Opening ${config.name} is blocked by another connection (another tab on an older version?). ` +
            `Giving up in ${BLOCKED_GRACE_MS}ms if it doesn't yield.`,
        );
        blockedTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(
            new Error(
              `Opening ${config.name} was blocked by another connection for ${BLOCKED_GRACE_MS}ms. ` +
                "Close other tabs of this app and reload.",
            ),
          );
        }, BLOCKED_GRACE_MS);
      };

      request.onerror = () => {
        clearTimeout(blockedTimer);
        if (settled) return;
        settled = true;
        console.error(`Failed to open ${config.name}:`, request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        clearTimeout(blockedTimer);
        const db = request.result;
        // We already gave up waiting: close it rather than hold a handle nobody
        // awaits, or we become the next tab's blocker.
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        console.log(`Successfully opened ${config.name}`);

        // Another tab wants a newer schema. Forget BEFORE closing: a cached but
        // closed handle is worse than none, because every transaction on it throws.
        db.onversionchange = () => {
          console.warn(
            `${config.name}: another tab requested a version change; closing this connection`,
          );
          this.databases.delete(config.name);
          this.initPromises.delete(config.name);
          db.close();
        };

        // Set up close handler to clean up our references
        db.onclose = () => {
          console.log(`Database ${config.name} closed`);
          this.databases.delete(config.name);
          this.initPromises.delete(config.name);
        };

        resolve(db);
      };

      request.onupgradeneeded = (event) => {
        const db = request.result;
        const oldVersion = event.oldVersion;
        const transaction = request.transaction;

        console.log(
          `Upgrading ${config.name} from v${oldVersion} to v${config.version}`,
        );

        // Create or update object stores
        config.stores.forEach((storeConfig) => {
          let store: IDBObjectStore | undefined;

          if (db.objectStoreNames.contains(storeConfig.name)) {
            // Store exists - get reference for migration
            console.log(`Object store '${storeConfig.name}' already exists`);
            store = transaction?.objectStore(storeConfig.name);

            // Add new indexes if they don't exist
            if (storeConfig.indexes && store) {
              storeConfig.indexes.forEach((indexConfig) => {
                if (!store?.indexNames.contains(indexConfig.name)) {
                  store?.createIndex(indexConfig.name, indexConfig.keyPath, {
                    unique: indexConfig.unique,
                  });
                  console.log(
                    `Created index '${indexConfig.name}' on '${storeConfig.name}'`,
                  );
                }
              });
            }
          } else {
            // Create new object store
            const options: IDBObjectStoreParameters = {};
            if (storeConfig.keyPath) {
              options.keyPath = storeConfig.keyPath;
            }
            if (storeConfig.autoIncrement) {
              options.autoIncrement = storeConfig.autoIncrement;
            }

            store = db.createObjectStore(storeConfig.name, options);
            console.log(`Created object store '${storeConfig.name}'`);

            // Create indexes
            if (storeConfig.indexes) {
              storeConfig.indexes.forEach((indexConfig) => {
                store?.createIndex(indexConfig.name, indexConfig.keyPath, {
                  unique: indexConfig.unique,
                });
                console.log(
                  `Created index '${indexConfig.name}' on '${storeConfig.name}'`,
                );
              });
            }
          }
        });

        if (config.name === "stirling-pdf-files" && transaction) {
          this.migrateFileMetadata(transaction, oldVersion);
        }

        // Drop stores that the SaaS lineage created in v6 but that this
        // codebase doesn't use. We use a different folder model now
        // (a `folders` store plus a `folderId` foreign key on each
        // file row), so folder_members / folder_run_states /
        // smart_folders are dead weight. The deleteObjectStore calls
        // must happen inside this versionchange transaction.
        if (config.name === "stirling-pdf-files") {
          for (const orphan of [
            "folder_members",
            "folder_run_states",
            "smart_folders",
          ]) {
            if (db.objectStoreNames.contains(orphan)) {
              db.deleteObjectStore(orphan);
              console.info(`Dropped orphan SaaS store: ${orphan}`);
            }
          }
        }
      };
    });
  }

  /**
   * Fills `file_metadata` from the records in `files`, which held metadata and bytes
   * together before v12.
   *
   * Never writes to `files`: writing a stored blob back is what makes WebKit lose it
   * (see FILE_BYTES_STORE), so the old fields stay on those rows, unread.
   *
   * Every per-version default belongs in this one cursor walk. Two walks in the same
   * upgrade interleave, and the second writes back rows it read before the first
   * changed them.
   */
  private migrateFileMetadata(
    transaction: IDBTransaction,
    oldVersion: number,
  ): void {
    if (oldVersion === 0 || oldVersion >= 12) return;

    const metadataStore = transaction.objectStore(FILE_METADATA_STORE);
    const cursor = transaction.objectStore(FILE_BYTES_STORE).openCursor();
    let migrated = 0;

    cursor.onsuccess = (event) => {
      const result = (event.target as IDBRequest)
        .result as IDBCursorWithValue | null;
      if (!result) {
        console.log(`File metadata migration complete (${migrated} records).`);
        return;
      }
      const { data: _bytes, ...metadata } = result.value;

      // v3: file history fields. Sensible defaults so existing files keep
      // showing up in the recent view and act as their own version root.
      if (oldVersion < 3) {
        metadata.isLeaf ??= true;
        metadata.versionNumber ??= 1;
        metadata.originalFileId ??= metadata.id;
        metadata.toolHistory ??= [];
      }

      // Gated on presence, not version: the SaaS lineage reached v8 without this field.
      if (metadata.folderId === undefined) metadata.folderId = null;

      try {
        metadataStore.put(metadata);
        migrated += 1;
      } catch (error) {
        // Aborting rolls the version bump back too, so the next page load retries
        // instead of opening a library with files missing from it.
        console.error("Failed to migrate record:", metadata.id, error);
        transaction.abort();
        return;
      }
      result.continue();
    };

    cursor.onerror = (event) => {
      // Abort for the same reason as the per-record catch above.
      const err = (event.target as IDBRequest).error;
      console.error("File metadata migration cursor failed:", err);
      try {
        transaction.abort();
      } catch {
        // Already aborted - ignore.
      }
    };
  }

  /**
   * Get database connection (must be already opened)
   */
  getDatabase(name: string): IDBDatabase | null {
    return this.databases.get(name) || null;
  }

  /**
   * Close database connection
   */
  closeDatabase(name: string): void {
    const db = this.databases.get(name);
    if (db) {
      db.close();
      this.databases.delete(name);
      this.initPromises.delete(name);
    }
  }

  /**
   * Close all database connections
   */
  closeAllDatabases(): void {
    this.databases.forEach((db, name) => {
      console.log(`Closing database: ${name}`);
      db.close();
    });
    this.databases.clear();
    this.initPromises.clear();
  }

  /**
   * Delete database completely
   */
  async deleteDatabase(name: string): Promise<void> {
    // Close connection if open
    this.closeDatabase(name);

    return new Promise((resolve, reject) => {
      const deleteRequest = indexedDB.deleteDatabase(name);
      // A delete blocks exactly like an upgrade, and this one is awaited on the
      // files open path - so an unguarded block hangs the whole storage layer.
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | undefined;

      deleteRequest.onblocked = () => {
        console.warn(
          `Deleting ${name} is blocked by another connection; giving up in ${BLOCKED_GRACE_MS}ms.`,
        );
        blockedTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(
            new Error(
              `Deleting ${name} was blocked by another connection for ${BLOCKED_GRACE_MS}ms.`,
            ),
          );
        }, BLOCKED_GRACE_MS);
      };

      deleteRequest.onerror = () => {
        clearTimeout(blockedTimer);
        if (settled) return;
        settled = true;
        reject(deleteRequest.error);
      };
      deleteRequest.onsuccess = () => {
        clearTimeout(blockedTimer);
        if (settled) return;
        settled = true;
        console.log(`Deleted database: ${name}`);
        resolve();
      };
    });
  }

  /**
   * Check if a database exists and what version it is
   */
  async getDatabaseVersion(name: string): Promise<number | null> {
    return new Promise((resolve) => {
      // This probe runs BEFORE the guarded open, and a versionless open can be
      // delayed indefinitely by another tab mid-versionchange. Unknown after the
      // grace period beats hanging every storage consumer: the real open that
      // follows has its own blocked guard and a message the user can act on.
      const giveUp = setTimeout(() => {
        console.warn(
          `Version probe for ${name} did not answer in ${BLOCKED_GRACE_MS}ms; proceeding without it.`,
        );
        resolve(null);
      }, BLOCKED_GRACE_MS);
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        clearTimeout(giveUp);
        const db = request.result;
        const version = db.version;
        db.close();
        resolve(version);
      };
      request.onerror = () => {
        clearTimeout(giveUp);
        resolve(null);
      };
      request.onupgradeneeded = () => {
        // Cancel the upgrade
        request.transaction?.abort();
        clearTimeout(giveUp);
        resolve(null);
      };
    });
  }
}

/**
 * File contents, one `{ id, data }` row per file. Never put a Blob over an existing row:
 * putting a stored one back, even unchanged, makes WebKit lose its bytes under
 * overlapping writes (`NotFoundError` on read, `UnknownError` on write). Rewrite a row
 * only to change its contents, as an ArrayBuffer. Anything else that changes about a
 * file goes in {@link FILE_METADATA_STORE}.
 *
 * Rows older than v12 also carry the metadata they had then. It is stale; never read it.
 */
export const FILE_BYTES_STORE = "files";
/** Everything about a stored file except its contents. A file exists only if it has a row
 *  in both stores, so add and delete them in one transaction. */
export const FILE_METADATA_STORE = "file_metadata";

// Pre-defined database configurations
export const DATABASE_CONFIGS = {
  FILES: {
    name: "stirling-pdf-files",
    // v10 existed briefly with only one of the two browser-folder stores; v11 declares
    // both, so every v10 profile upgrades to a full schema.
    version: 12,
    stores: [
      { name: FILE_BYTES_STORE, keyPath: "id" },
      {
        name: FILE_METADATA_STORE,
        keyPath: "id",
        indexes: [
          { name: "name", keyPath: "name", unique: false },
          { name: "lastModified", keyPath: "lastModified", unique: false },
          { name: "originalFileId", keyPath: "originalFileId", unique: false },
          { name: "parentFileId", keyPath: "parentFileId", unique: false },
          { name: "versionNumber", keyPath: "versionNumber", unique: false },
          { name: "folderId", keyPath: "folderId", unique: false },
        ],
      },
      {
        name: "folders",
        keyPath: "id",
        indexes: [
          {
            name: "parentFolderId",
            keyPath: "parentFolderId",
            unique: false,
          },
          { name: "name", keyPath: "name", unique: false },
          { name: "createdAt", keyPath: "createdAt", unique: false },
        ],
      },
      {
        name: "local_folders",
        keyPath: "id",
        indexes: [{ name: "name", keyPath: "name", unique: false }],
      },
      // Browser-owned folders (kind "virtual"), deliberately a separate store from
      // `folders`: that one is a cache the server sync wipes wholesale on every pull,
      // and these rows have no server copy to be restored from.
      {
        name: "virtual_folders",
        keyPath: "id",
        indexes: [
          {
            name: "parentFolderId",
            keyPath: "parentFolderId",
            unique: false,
          },
          { name: "name", keyPath: "name", unique: false },
          { name: "createdAt", keyPath: "createdAt", unique: false },
        ],
      },
    ],
  } as DatabaseConfig,

  DRAFTS: {
    name: "stirling-pdf-drafts",
    version: 1,
    stores: [
      {
        name: "drafts",
        keyPath: "id",
      },
    ],
  } as DatabaseConfig,

  PREFERENCES: {
    name: "stirling-pdf-preferences",
    version: 1,
    stores: [
      {
        name: "preferences",
        keyPath: "key",
      },
    ],
  } as DatabaseConfig,

  PDF_PROBE: {
    name: "stirling-pdf-probe",
    version: 1,
    stores: [{ name: "facts", keyPath: "fileId" }],
  } as DatabaseConfig,
} as const;

export const indexedDBManager = IndexedDBManager.getInstance();
