// @vitest-environment jsdom
import { describe, expect, test, afterEach, beforeEach, vi } from "vitest";
import "fake-indexeddb/auto";
import { expectConsole } from "@editor/tests/failOnConsole";
import {
  FILE_BYTES_STORE,
  FILE_METADATA_STORE,
} from "@editor/services/indexedDBManager";

/**
 * WebKit refuses blob values when it can't write the blob's backing file, so
 * every upload silently failed to persist after #7175. Retried as a copy now.
 *
 * It can also accept one and then lose the backing store. fake-indexeddb returns no
 * Blob, so that loss is injected at the read; real round-trips: the e2e spec.
 */

const alertMock = vi.hoisted(() => vi.fn());
vi.mock("@editor/components/toast", () => ({
  alert: (options: unknown) => alertMock(options),
}));

const nativeAdd = IDBObjectStore.prototype.add;
const nativePut = IDBObjectStore.prototype.put;
const nativeGet = IDBObjectStore.prototype.get;

/** What each `add` attempt carried in `data`: blob path or copy path. */
let attempts: Array<"blob" | "copy"> = [];
/** The same, for `put` - the rewrite path a lost backing store recovers through. */
let putAttempts: Array<"blob" | "copy"> = [];

/** An IDBRequest that fails asynchronously, the way WebKit rejects blob puts, taking
 *  its transaction with it as an unhandled request error does. */
class FailingRequest extends EventTarget {
  onerror: ((event: Event) => void) | null = null;
  onsuccess: ((event: Event) => void) | null = null;

  constructor(
    readonly error: DOMException,
    transaction?: IDBTransaction,
  ) {
    super();
    queueMicrotask(() => {
      this.onerror?.(new Event("error"));
      transaction?.abort();
    });
  }
}

/** An IDBRequest that never settles, the way WebKit sometimes stalls a blob put.
 *  Chained reads keep the transaction open until something aborts it. */
class StalledRequest extends EventTarget {
  onerror: ((event: Event) => void) | null = null;
  onsuccess: ((event: Event) => void) | null = null;

  constructor(store: IDBObjectStore) {
    super();
    const keepOpen = () => {
      try {
        nativeGet.call(store, "__stall__").onsuccess = keepOpen;
      } catch {
        // Aborted: nothing left to hold open.
      }
    };
    keepOpen();
  }
}

function addNatively(
  store: IDBObjectStore,
  value: unknown,
  key?: IDBValidKey,
): IDBRequest<IDBValidKey> {
  return key === undefined
    ? nativeAdd.call(store, value)
    : nativeAdd.call(store, value, key);
}

/** Record every add of a file's bytes, optionally failing or stalling the blob-valued ones. */
function instrumentAdd(options: {
  rejectBlobs: boolean;
  stallBlobs?: boolean;
}) {
  IDBObjectStore.prototype.add = function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (this.name !== FILE_BYTES_STORE) return addNatively(this, value, key);
    const isBlob = (value as { data?: unknown } | null)?.data instanceof Blob;
    attempts.push(isBlob ? "blob" : "copy");
    if (isBlob && options.stallBlobs) {
      return new StalledRequest(this) as unknown as IDBRequest<IDBValidKey>;
    }
    if (isBlob && options.rejectBlobs) {
      return new FailingRequest(
        new DOMException(
          "Error preparing Blob/File data to be stored in object store",
          "UnknownError",
        ),
        this.transaction,
      ) as unknown as IDBRequest<IDBValidKey>;
    }
    return addNatively(this, value, key);
  } as typeof IDBObjectStore.prototype.add;
}

/** Record every put of a file's bytes, so the copy-rewrite recovery can be observed. */
function instrumentPut() {
  IDBObjectStore.prototype.put = function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (this.name === FILE_BYTES_STORE) {
      putAttempts.push(
        (value as { data?: unknown } | null)?.data instanceof Blob
          ? "blob"
          : "copy",
      );
    }
    return key === undefined
      ? nativePut.call(this, value)
      : nativePut.call(this, value, key);
  } as typeof IDBObjectStore.prototype.put;
}

/** A stored blob whose backing store the engine has lost: it still reports a name,
 *  type and size, and every read of its bytes fails the way WebKit's does. */
function blobWithLostBackingStore(): Blob {
  const lost = () => {
    throw new DOMException(
      "The object can not be found here.",
      "NotFoundError",
    );
  };
  return Object.assign(
    new Blob(["%PDF-1.7 stirling"], { type: "application/pdf" }),
    { slice: lost, arrayBuffer: lost, text: lost, stream: lost },
  );
}

/** The next `deadReads` reads of a file's bytes come back with a lost backing store, later ones
 *  untouched - so a repaired record can still be read normally. */
function loseBackingStoreOnRead(deadReads: number) {
  let remaining = deadReads;
  IDBObjectStore.prototype.get = function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    const request = nativeGet.call(this, key as IDBValidKey);
    if (this.name !== FILE_BYTES_STORE) return request;
    // One substitution per request, however often `result` is read.
    let injected = false;
    return new Proxy(request, {
      get(target, prop) {
        // Receiver must be the real request: IDBRequest's accessors are branded.
        const value = Reflect.get(target, prop, target);
        if (prop !== "result") {
          return typeof value === "function" ? value.bind(target) : value;
        }
        if (!value || injected || remaining === 0) return value;
        injected = true;
        remaining--;
        return { ...(value as object), data: blobWithLostBackingStore() };
      },
      set(target, prop, value) {
        Reflect.set(target, prop, value, target);
        return true;
      },
    });
  } as typeof IDBObjectStore.prototype.get;
}

/** A fresh service per test: the blob decision is remembered by design, so
 *  tests must not inherit it from each other. */
async function freshFileStorage() {
  vi.resetModules();
  const [{ fileStorage }, { createStirlingFile, createNewStirlingFileStub }] =
    await Promise.all([
      import("@editor/services/fileStorage"),
      import("@editor/types/fileContext"),
    ]);
  const store = async (name: string) => {
    const file = new File(["%PDF-1.7 stirling"], name, {
      type: "application/pdf",
    });
    const stub = createNewStirlingFileStub(file);
    await fileStorage.storeStirlingFile(
      createStirlingFile(file, stub.id),
      stub,
    );
    return stub.id;
  };
  return { fileStorage, store };
}

beforeEach(() => {
  attempts = [];
  putAttempts = [];
  alertMock.mockClear();
  // The blob verdict is deliberately durable, so each test must start undecided.
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  IDBObjectStore.prototype.add = nativeAdd;
  IDBObjectStore.prototype.put = nativePut;
  IDBObjectStore.prototype.get = nativeGet;
});

/** Abort the transaction the moment a write is issued over it. */
function abortOnPut() {
  IDBObjectStore.prototype.put = function (this: IDBObjectStore) {
    const request = new FailingRequest(
      new DOMException("transaction aborted", "AbortError"),
    ) as unknown as IDBRequest<IDBValidKey>;
    this.transaction.abort();
    return request;
  } as typeof IDBObjectStore.prototype.put;
}

describe("read-modify-write — a refused rewrite must not hang or vanish", () => {
  /** The abort guard used to sit on the read promise, leaving the write with a
   *  dead reject - and `.catch` can't rescue a promise that never settles. */
  test("settles instead of hanging when the write transaction aborts", async () => {
    expectConsole.error(/Failed to mark file as processed/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("aborts.pdf");

    abortOnPut();

    // Before the fix this never settled and the test timed out.
    await expect(fileStorage.markFileAsProcessed(id)).resolves.toBe(false);
  });

  test("a metadata rewrite still commits, and reports commit not put", async () => {
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("rewrite.pdf");

    await expect(fileStorage.markFileAsProcessed(id)).resolves.toBe(true);
    // Missing record: `false`, not a throw and not a claim of success.
    await expect(
      fileStorage.markFileAsProcessed("nope" as never),
    ).resolves.toBe(false);
    expect((await fileStorage.getStirlingFile(id))?.name).toBe("rewrite.pdf");
  });
});

describe("storeStirlingFile — blob-value fallback", () => {
  test("stores the File by reference when the engine accepts blob values", async () => {
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });

    const id = await store("by-reference.pdf");

    expect(attempts).toEqual(["blob"]);
    expect((await fileStorage.getStirlingFile(id))?.name).toBe(
      "by-reference.pdf",
    );
  });

  test("falls back to a copy when the engine rejects blob values, and the file stays readable", async () => {
    expectConsole.warn(/IndexedDB rejected a Blob value/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: true });

    const id = await store("webkit.pdf");

    expect(attempts).toEqual(["blob", "copy"]);
    // Readable back is what rehydration, thumbnails and backfill depend on.
    expect((await fileStorage.getStirlingFile(id))?.name).toBe("webkit.pdf");
  });

  test("falls back to a copy when a blob write never settles, without giving up on blobs", async () => {
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false, stallBlobs: true });
    // Open the database on real timers; fake-indexeddb can't run under fake ones.
    await fileStorage.getStirlingFile("warm-up" as never);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const pending = store("stalled.pdf");
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    const id = await pending;

    expect(attempts).toEqual(["blob", "copy"]);
    expect((await fileStorage.getStirlingFile(id))?.name).toBe("stalled.pdf");
    // A stall may only be queueing, so the next file still tries a blob.
    instrumentAdd({ rejectBlobs: false });
    attempts = [];
    await store("next.pdf");
    expect(attempts).toEqual(["blob"]);
  });

  test("remembers the rejection, so later files skip the doomed blob attempt", async () => {
    expectConsole.warn(/IndexedDB rejected a Blob value/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: true });

    await store("first.pdf");
    attempts = [];
    const id = await store("second.pdf");

    // Straight to the copy path, and only the one warning expected above.
    expect(attempts).toEqual(["copy"]);
    expect((await fileStorage.getStirlingFile(id))?.name).toBe("second.pdf");
  });

  /** Committing is not evidence the bytes survived, and by the next reload the
   *  source File is gone: without this the upload looks fine and the file is dead. */
  test("repairs a record whose stored blob loses its backing store", async () => {
    expectConsole.warn(/could not read its bytes back/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    instrumentPut();
    loseBackingStoreOnRead(1); // only the store's own read-back is dead

    const id = await store("dead-on-arrival.pdf");

    // Accepted as a blob, then rewritten from the file still in hand.
    expect(attempts).toEqual(["blob"]);
    expect(putAttempts).toEqual(["copy"]);
    expect((await fileStorage.getStirlingFile(id))?.name).toBe(
      "dead-on-arrival.pdf",
    );
    // Self-healed, so nothing to tell the user about.
    expect(alertMock).not.toHaveBeenCalled();
  });

  test("does not retry a failure a copy can't fix (quota)", async () => {
    const { store } = await freshFileStorage();
    IDBObjectStore.prototype.add = function (this: IDBObjectStore) {
      attempts.push("blob");
      throw new DOMException("no space left", "QuotaExceededError");
    } as typeof IDBObjectStore.prototype.add;

    await expect(store("too-big.pdf")).rejects.toThrow(/no space left/);
    expect(attempts).toEqual(["blob"]);
  });
});

/** An earlier session's record can't be repaired, and the user has to be told - but
 *  the telling must never gate the open. Awaiting the probe stalled every file in
 *  Safari, where the probe read of a lost backing store never settles. */
describe("reads — a stored blob whose bytes are gone", () => {
  test("hands the file over and reports the loss out of band", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("lost.pdf");

    loseBackingStoreOnRead(5); // every read from here on

    // Not null, and not awaited on the probe: the caller is never blocked.
    expect((await fileStorage.getStirlingFile(id))?.name).toBe("lost.pdf");
    await new Promise((resolve) => setTimeout(resolve));

    // Told once, not once per reader: every consumer of the file hits this record.
    expect(alertMock).toHaveBeenCalledTimes(1);
    expect(alertMock.mock.calls[0][0]).toMatchObject({
      alertType: "warning",
      body: expect.stringContaining("lost.pdf"),
    });
  });

  /** The loop this closes: a reload re-decides optimistically, writes blobs the
   *  engine loses again, and the browser never settles on a shape that works. */
  test("remembers across reloads that this browser loses blob values", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const first = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await first.store("lost.pdf");
    loseBackingStoreOnRead(1);
    expect(await first.fileStorage.getStirlingFile(id)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve));

    // A new page load: a fresh service, same browser profile.
    const next = await freshFileStorage();
    attempts = [];
    const later = await next.store("after-reload.pdf");

    expect(attempts).toEqual(["copy"]);
    expect((await next.fileStorage.getStirlingFile(later))?.name).toBe(
      "after-reload.pdf",
    );
  });

  test("stops offering blob values for the rest of the session", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const first = await store("lost.pdf");

    loseBackingStoreOnRead(1);
    expect(await fileStorage.getStirlingFile(first)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve));

    // An engine that loses a blob it accepted can't be trusted with the next one,
    // so the read failure degrades writes too.
    attempts = [];
    const second = await store("later.pdf");
    expect(attempts).toEqual(["copy"]);
    expect((await fileStorage.getStirlingFile(second))?.name).toBe("later.pdf");
  });
});

/** Deleting a file used to leave its superseded versions in storage forever,
 *  invisible (listings filter on isLeaf) and still holding their full bytes. */
describe("orphanedAncestorIds", () => {
  const store = async (
    fileStorage: { storeStirlingFile: (f: never, s: never) => Promise<void> },
    id: string,
    parentFileId: string | undefined,
    isLeaf: boolean,
  ) => {
    const { createStirlingFile, createNewStirlingFileStub } =
      await import("@editor/types/fileContext");
    const file = new File(["%PDF-1.7"], `${id}.pdf`, {
      type: "application/pdf",
    });
    const base = createNewStirlingFileStub(file);
    await fileStorage.storeStirlingFile(
      createStirlingFile(file, id as never) as never,
      { ...base, id, isLeaf, parentFileId, originalFileId: "v1" } as never,
    );
  };

  test("takes the superseded versions with the leaf", async () => {
    const { fileStorage } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    await store(fileStorage, "v1", undefined, false);
    await store(fileStorage, "v2", "v1", true);

    expect(await fileStorage.orphanedAncestorIds(["v2" as never])).toEqual([
      "v1",
    ]);
  });

  test("takes every superseded version down a long chain", async () => {
    const { fileStorage } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    await store(fileStorage, "chain-1", undefined, false);
    await store(fileStorage, "chain-2", "chain-1", false);
    await store(fileStorage, "chain-3", "chain-2", true);

    expect(await fileStorage.orphanedAncestorIds(["chain-3" as never])).toEqual(
      ["chain-2", "chain-1"],
    );
  });

  test("keeps a split sibling's whole lineage down a long chain", async () => {
    const { fileStorage } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    await store(fileStorage, "fork-1", undefined, false);
    await store(fileStorage, "fork-2", "fork-1", false);
    await store(fileStorage, "fork-3a", "fork-2", true);
    await store(fileStorage, "fork-3b", "fork-2", true);

    expect(await fileStorage.orphanedAncestorIds(["fork-3a" as never])).toEqual(
      [],
    );
  });

  test("leaves a kept version and its history", async () => {
    const { fileStorage } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    await store(fileStorage, "open-1", undefined, false);
    await store(fileStorage, "open-2", "open-1", false);
    await store(fileStorage, "open-3", "open-2", true);

    expect(
      await fileStorage.orphanedAncestorIds(
        ["open-3" as never],
        new Set(["open-2"]),
      ),
    ).toEqual([]);
  });

  test("leaves a split sibling's history alone", async () => {
    const { fileStorage } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    // Distinct ids: the fake database outlives the module reset between tests.
    await store(fileStorage, "split-root", undefined, false);
    await store(fileStorage, "split-a", "split-root", true);
    await store(fileStorage, "split-b", "split-root", true);

    // `split-b` still descends from the root, so deleting `split-a` can't strip it.
    expect(await fileStorage.orphanedAncestorIds(["split-a" as never])).toEqual(
      [],
    );
    // Once both leaves go, the shared ancestor is genuinely unreachable.
    expect(
      await fileStorage.orphanedAncestorIds([
        "split-a" as never,
        "split-b" as never,
      ]),
    ).toEqual(["split-root"]);
  });
});

/** Handing dead bytes over is only safe if whoever holds them is told to let go -
 *  otherwise the viewer renders a document that never loads (an endless spinner). */
describe("confirmed-unreadable records", () => {
  test("notifies listeners and refuses to hand the same file out twice", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const { fileStorage, store } = await freshFileStorage();
    const { onRecordUnreadable } = await import("@editor/services/fileStorage");
    instrumentAdd({ rejectBlobs: false });
    const id = await store("doomed.pdf");

    const dropped: string[] = [];
    const unsubscribe = onRecordUnreadable((fileId) => dropped.push(fileId));

    loseBackingStoreOnRead(5);
    // First read still hands the file over: the probe is out of band.
    expect(await fileStorage.getStirlingFile(id)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve));

    // The holder is told, so the workbench can drop it instead of spinning.
    expect(dropped).toEqual([id]);
    // And a second consumer never gets the same dead bytes.
    expect(await fileStorage.getStirlingFile(id)).toBeNull();

    unsubscribe();
  });
});

/** A readable-blob substitute, for the rescue path: fake-indexeddb never returns
 *  Blob values, so a healthy legacy blob record is injected the same way a dead
 *  one is. */
function substituteHealthyBlobOnRead(
  reads: number,
  makeBlob = () => new Blob(["%PDF-1.7 stirling"], { type: "application/pdf" }),
) {
  let remaining = reads;
  IDBObjectStore.prototype.get = function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    const request = nativeGet.call(this, key as IDBValidKey);
    if (this.name !== FILE_BYTES_STORE) return request;
    let injected = false;
    return new Proxy(request, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop !== "result") {
          return typeof value === "function" ? value.bind(target) : value;
        }
        if (!value || injected || remaining === 0) return value;
        injected = true;
        remaining--;
        return { ...(value as object), data: makeBlob() };
      },
      set(target, prop, value) {
        Reflect.set(target, prop, value, target);
        return true;
      },
    });
  } as typeof IDBObjectStore.prototype.get;
}

/** Listings never read bytes, so opening a file is what proves them gone. From then on
 *  its row lists as data-lost instead of a file that pretends to open. */
describe("opening a file audits its bytes", () => {
  test("flags a dead file on its stub once the audit lands", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("husk.pdf");

    loseBackingStoreOnRead(1);
    expect(
      (await fileStorage.getStirlingFileStub(id))?.dataUnavailable,
    ).toBeUndefined();
    expect(await fileStorage.getStirlingFile(id)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve));

    expect((await fileStorage.getStirlingFileStub(id))?.dataUnavailable).toBe(
      true,
    );
  });

  test("rescues a still-readable legacy blob to a copy on a no-blob browser", async () => {
    // The durable verdict says this browser loses blob values...
    localStorage.setItem("stirling.indexeddb.blobValuesUnsupported.v2", "true");
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    instrumentPut();
    const id = await store("legacy.pdf");

    // ...and a legacy record still holds a READABLE blob: save it while we can.
    substituteHealthyBlobOnRead(5);
    await fileStorage.getStirlingFile(id);
    await vi.waitFor(() => expect(putAttempts).toContain("copy"));
    // Rescued, not condemned: the stub stays openable.
    expect(
      (await fileStorage.getStirlingFileStub(id))?.dataUnavailable,
    ).toBeUndefined();
  });
});

/** Putting a stored Blob back, even unchanged, is what makes WebKit lose its bytes, and
 *  a hung request on the bytes store blocks whatever else has that store open. */
describe("the bytes store is left alone", () => {
  /** Every transaction opened from here on that includes the bytes store. */
  function watchBytesTransactions() {
    const modes: IDBTransactionMode[] = [];
    const transaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(
      function (this: IDBDatabase, stores, mode, options) {
        if ([stores].flat().includes(FILE_BYTES_STORE)) {
          modes.push(mode ?? "readonly");
        }
        return transaction.call(this, stores, mode, options);
      },
    );
    return modes;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  type Storage = Awaited<ReturnType<typeof freshFileStorage>>["fileStorage"];
  type Id = Parameters<Storage["getStirlingFile"]>[0];

  test.each<[string, (storage: Storage, id: Id) => Promise<unknown>]>([
    [
      "a classification stamp",
      (storage, id) =>
        storage.updateFileMetadata(id, { classificationLabels: ["invoice"] }),
    ],
    ["a thumbnail", (storage, id) => storage.updateThumbnail(id, "data:,x")],
    ["marking processed", (storage, id) => storage.markFileAsProcessed(id)],
    ["marking leaf", (storage, id) => storage.markFileAsLeaf(id)],
    [
      "a folder move",
      (storage, id) => storage.moveFilesToFolder([id], "folder" as never),
    ],
    [
      "a folder delete",
      (storage) => storage.clearFolderForFiles(["folder" as never]),
    ],
    ["reading a stub", (storage, id) => storage.getStirlingFileStub(id)],
    ["listing every file", (storage) => storage.getAllStirlingFileStubs()],
    ["listing leaves", (storage) => storage.getLeafStirlingFileStubs()],
  ])("by %s", async (_name, act) => {
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("untouched.pdf");
    const touched = watchBytesTransactions();

    await act(fileStorage, id);

    expect(touched).toEqual([]);
  });

  test("by the thumbnail TTL bump a listing triggers", async () => {
    const { fileStorage, store } = await freshFileStorage();
    instrumentAdd({ rejectBlobs: false });
    const id = await store("ageing.pdf");
    const twentyDaysAgo = Date.now() - 20 * 24 * 60 * 60 * 1000;
    await fileStorage.updateFileMetadata(id, {
      isEncrypted: false,
      thumbnail: "data:,x",
      thumbnailStoredAt: twentyDaysAgo,
    });
    const touched = watchBytesTransactions();
    const bumped: number[] = [];
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value) {
      if (value.id === id) bumped.push(value.thumbnailStoredAt);
      return nativePut.call(this, value);
    } as typeof IDBObjectStore.prototype.put;

    await fileStorage.getAllStirlingFileStubs();

    await vi.waitFor(() => expect(bumped).toHaveLength(1));
    expect(bumped[0]).toBeGreaterThan(twentyDaysAgo);
    expect(touched).toEqual([]);
  });
});

describe("a file's two rows live and die together", () => {
  async function rowCounts(id: string) {
    const { indexedDBManager, DATABASE_CONFIGS } =
      await import("@editor/services/indexedDBManager");
    const db = await indexedDBManager.openDatabase(DATABASE_CONFIGS.FILES);
    const count = (store: string) =>
      new Promise<number>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).count(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    return {
      bytes: await count(FILE_BYTES_STORE),
      metadata: await count(FILE_METADATA_STORE),
    };
  }

  test("a delete takes both", async () => {
    const { fileStorage, store } = await freshFileStorage();
    const one = await store("one.pdf");
    const two = await store("two.pdf");
    const three = await store("three.pdf");
    expect(await rowCounts(one)).toEqual({ bytes: 1, metadata: 1 });

    await fileStorage.deleteStirlingFile(one);
    await fileStorage.deleteMultipleStirlingFiles([two]);

    const gone = { bytes: 0, metadata: 0 };
    expect(await rowCounts(one)).toEqual(gone);
    expect(await rowCounts(two)).toEqual(gone);
    expect(await rowCounts(three)).toEqual({ bytes: 1, metadata: 1 });

    await fileStorage.clearAll();
    expect(await rowCounts(three)).toEqual(gone);
  });

  test("a refused metadata row takes the bytes back with it", async () => {
    const { fileStorage, store } = await freshFileStorage();
    const id = await store("first.pdf");
    const { createStirlingFile } = await import("@editor/types/fileContext");
    await fileStorage.deleteStirlingFile(id);
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, value) {
      if (this.name === FILE_METADATA_STORE) {
        return new FailingRequest(
          new DOMException("no space left", "QuotaExceededError"),
          this.transaction,
        ) as unknown as IDBRequest<IDBValidKey>;
      }
      return nativeAdd.call(this, value);
    } as typeof IDBObjectStore.prototype.add;

    const file = new File(["%PDF-1.7"], "first.pdf");
    await expect(
      fileStorage.storeStirlingFile(createStirlingFile(file, id), {
        id,
      } as never),
    ).rejects.toThrow();
    expect(await rowCounts(id)).toEqual({ bytes: 0, metadata: 0 });
  });
});

/** A linked file whose disk original was edited elsewhere: the stored copy must follow. */
describe("replaceFileContents", () => {
  const bytesOf = (text: string) =>
    Uint8Array.from(text, (char) => char.charCodeAt(0)).buffer;
  const edited = bytesOf("%PDF-1.7 edited on disk");
  // setupTests stubs arrayBuffer() with fixed bytes, so stored ones are read through
  // FileReader.
  const textOf = (file: File | null) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file!);
    });
  const updates = {
    size: 23,
    lastModified: 9000,
    diskSyncedSize: 23,
    diskSyncedModifiedMs: 9000,
  };

  const refuseNewBytes = () => {
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value) {
      if (this.name === FILE_BYTES_STORE) {
        return new FailingRequest(
          new DOMException("no space left", "QuotaExceededError"),
          this.transaction,
        ) as unknown as IDBRequest<IDBValidKey>;
      }
      return nativePut.call(this, value);
    } as typeof IDBObjectStore.prototype.put;
  };

  test("stores the new bytes with their metadata, never as a Blob", async () => {
    const { fileStorage, store } = await freshFileStorage();
    const id = await store("linked.pdf");
    instrumentPut();

    await expect(
      fileStorage.replaceFileContents(id, edited, updates),
    ).resolves.toBe(true);

    expect(putAttempts).toEqual(["copy"]);
    const stored = await fileStorage.getStirlingFile(id);
    expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
    expect(await fileStorage.getStirlingFileStub(id)).toMatchObject(updates);
  });

  test("keeps the old baseline when the bytes cannot be written", async () => {
    expectConsole.error(/Failed to replace file contents/);
    const { fileStorage, store } = await freshFileStorage();
    const id = await store("linked.pdf");
    refuseNewBytes();

    await expect(
      fileStorage.replaceFileContents(id, edited, updates),
    ).resolves.toBe(false);

    // A new baseline over old bytes would stop the next open from re-reading disk.
    const stub = await fileStorage.getStirlingFileStub(id);
    expect(stub?.diskSyncedSize).toBeUndefined();
  });

  test("writes nothing for a file that is no longer stored", async () => {
    const { fileStorage, store } = await freshFileStorage();
    const id = await store("linked.pdf");
    await fileStorage.deleteStirlingFile(id);
    instrumentPut();

    await expect(
      fileStorage.replaceFileContents(id, edited, updates),
    ).resolves.toBe(false);
    expect(putAttempts).toEqual([]);
  });

  test("makes a file whose old bytes were lost readable again", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    const { fileStorage, store } = await freshFileStorage();
    const { onRecordRecovered } = await import("@editor/services/fileStorage");
    const recovered = vi.fn();
    onRecordRecovered(recovered);
    instrumentAdd({ rejectBlobs: false });
    const id = await store("linked.pdf");
    loseBackingStoreOnRead(1);
    await fileStorage.getStirlingFile(id);
    await vi.waitFor(async () =>
      expect(await fileStorage.getStirlingFile(id)).toBeNull(),
    );

    await fileStorage.replaceFileContents(id, edited, updates);

    expect(recovered).toHaveBeenCalledExactlyOnceWith(id);
    const stored = await fileStorage.getStirlingFile(id);
    expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
  });

  test("does not announce a recovery when the bytes cannot be written", async () => {
    expectConsole.warn(/could not read its bytes back/);
    expectConsole.error(/cannot be read/);
    expectConsole.error(/Failed to replace file contents/);
    const { fileStorage, store } = await freshFileStorage();
    const { onRecordRecovered } = await import("@editor/services/fileStorage");
    const recovered = vi.fn();
    onRecordRecovered(recovered);
    instrumentAdd({ rejectBlobs: false });
    const id = await store("linked.pdf");
    loseBackingStoreOnRead(1);
    await fileStorage.getStirlingFile(id);
    await vi.waitFor(async () =>
      expect(await fileStorage.getStirlingFile(id)).toBeNull(),
    );
    refuseNewBytes();

    await expect(
      fileStorage.replaceFileContents(id, edited, updates),
    ).resolves.toBe(false);

    expect(recovered).not.toHaveBeenCalled();
    expect(await fileStorage.getStirlingFile(id)).toBeNull();
  });

  test("is not reported lost by an audit of the old blob that fails late", async () => {
    expectConsole.warn(/could not read its bytes back/);
    const { fileStorage, store } = await freshFileStorage();
    const { onRecordUnreadable } = await import("@editor/services/fileStorage");
    const lost = vi.fn();
    onRecordUnreadable(lost);
    const id = await store("linked.pdf");

    let failAudit = () => {};
    const audit = new Promise<ArrayBuffer>((_resolve, reject) => {
      failAudit = () => reject(new DOMException("gone", "NotFoundError"));
    });
    const auditRead = vi.fn(() => audit);
    substituteHealthyBlobOnRead(1, () => {
      const blob = new Blob(["%PDF-1.7 stale"]);
      return Object.assign(blob, {
        slice: () => Object.assign(new Blob(["%"]), { arrayBuffer: auditRead }),
      });
    });
    await fileStorage.getStirlingFile(id);
    expect(auditRead).toHaveBeenCalled();

    await fileStorage.replaceFileContents(id, edited, updates);
    failAudit();
    await new Promise((resolve) => setTimeout(resolve));

    expect(lost).not.toHaveBeenCalled();
    const stored = await fileStorage.getStirlingFile(id);
    expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
  });

  test("is not reported lost by a read that was already under way", async () => {
    const { fileStorage, store } = await freshFileStorage();
    const { onRecordUnreadable } = await import("@editor/services/fileStorage");
    const lost = vi.fn();
    onRecordUnreadable(lost);
    const id = await store("linked.pdf");

    let failAudit = () => {};
    const audit = new Promise<ArrayBuffer>((_resolve, reject) => {
      failAudit = () => reject(new DOMException("gone", "NotFoundError"));
    });
    audit.catch(() => {});
    substituteHealthyBlobOnRead(1, () =>
      Object.assign(new Blob(["%PDF-1.7 stale"]), {
        slice: () =>
          Object.assign(new Blob(["%"]), { arrayBuffer: () => audit }),
      }),
    );
    const opening = fileStorage.getStirlingFile(id);
    await fileStorage.replaceFileContents(id, edited, updates);
    await opening;
    failAudit();
    await new Promise((resolve) => setTimeout(resolve));

    expect(lost).not.toHaveBeenCalled();
    const stored = await fileStorage.getStirlingFile(id);
    expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
  });

  test.each(["before", "after"])(
    "stores the same version when its input is superseded %s the new bytes land",
    async (order) => {
      const { fileStorage, store } = await freshFileStorage();
      const id = await store("linked.pdf");
      const supersede = () => fileStorage.markFileAsProcessed(id);
      const replace = () =>
        fileStorage.replaceFileContents(id, edited, updates);

      for (const write of order === "before"
        ? [supersede, replace]
        : [replace, supersede]) {
        await write();
      }

      const stored = await fileStorage.getStirlingFile(id);
      expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
      expect(await fileStorage.getStirlingFileStub(id)).toMatchObject({
        ...updates,
        isLeaf: false,
      });
    },
  );

  test("is not undone by a rescue that read the old blob first", async () => {
    localStorage.setItem("stirling.indexeddb.blobValuesUnsupported.v2", "true");
    const { fileStorage, store } = await freshFileStorage();
    const id = await store("linked.pdf");

    let releaseOldBytes = () => {};
    const released = new Promise<void>((resolve) => {
      releaseOldBytes = resolve;
    });
    const oldBytesRead = vi.fn(async () => {
      await released;
      return bytesOf("%PDF-1.7 stale");
    });
    const rescued = vi.spyOn(console, "info").mockImplementation(() => {});
    // The open and the rescue see the old blob; the row is replaced after that.
    substituteHealthyBlobOnRead(2, () =>
      Object.assign(new Blob(["%PDF-1.7 stale"]), {
        arrayBuffer: oldBytesRead,
      }),
    );
    await fileStorage.getStirlingFile(id);
    await vi.waitFor(() => expect(oldBytesRead).toHaveBeenCalled());

    await fileStorage.replaceFileContents(id, edited, updates);
    releaseOldBytes();
    await vi.waitFor(() => expect(rescued).toHaveBeenCalled());
    rescued.mockRestore();

    const stored = await fileStorage.getStirlingFile(id);
    expect(await textOf(stored)).toBe("%PDF-1.7 edited on disk");
  });
});
