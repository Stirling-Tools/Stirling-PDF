// oxlint-disable typescript/no-explicit-any -- impersonates Tauri's untyped
// `__TAURI_INTERNALS__` bridge; typing it would re-declare Tauri's private IPC.
import type { Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// Runs the real desktop build against an in-memory disk the test mutates
// between steps, so the disk-link paths execute for real without a Tauri
// process. Requires `vite --mode desktop`, or desktopFileLinkingSupported is
// false and every helper here is a no-op the app never consults.

export type DiskEntry = { bytes: number[]; modifiedMs: number };
export type SeedFile = {
  id: string;
  name: string;
  path: string;
  bytes: number[];
  baseline?: { size: number; modifiedMs: number };
  isDirty?: boolean;
  /** false seeds a superseded version, as a tool run leaves its input. */
  isLeaf?: boolean;
  versionNumber?: number;
  originalFileId?: string;
  parentFileId?: string;
};

/** Fake Tauri IPC over an in-memory disk the test mutates between steps. */

export interface TauriStubOptions {
  /** What `get_connection_config` answers; local mode by default. */
  connection?: unknown;
  /** Answers for further commands, by command name. */
  commands?: Record<string, unknown>;
}

export async function installTauri(page: Page, options: TauriStubOptions = {}) {
  await page.addInitScript((opts: TauriStubOptions) => {
    const w = window as any;
    w.isTauri = true;
    // Init script re-runs on every navigation, so the disk lives in sessionStorage -
    // a reload would otherwise empty it and make every file look deleted.
    w.__disk = JSON.parse(sessionStorage.getItem("__disk") || "{}");
    w.__saveDisk = () =>
      sessionStorage.setItem("__disk", JSON.stringify(w.__disk));
    w.__callbacks = {};
    // Lets a spec tell a build that reconciles against disk from one that
    // stubs it out: only the former ever asks for a file's disk state.
    w.__invoked = [];
    w.__listeners = {};
    let nextCb = 1;

    const stat = (p: string) => {
      const e = w.__disk[p];
      return e
        ? {
            availability: "present",
            size: e.bytes.length,
            modifiedMs: e.modifiedMs,
          }
        : { availability: "gone" };
    };

    // Desktop API calls go through tauri-plugin-http, not window.fetch, so
    // page.route() never sees them; delegating to fetch restores interception.
    const httpReqs: Record<number, any> = {};
    const httpRes: Record<number, { body: Uint8Array; read: boolean }> = {};
    let nextRid = 1;

    w.__TAURI_INTERNALS__ = {
      // getCurrentWindow()/getCurrentWebview() read straight off this.
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { windowLabel: "main", label: "main" },
      },
      transformCallback(cb: (v: unknown) => void) {
        const id = nextCb++;
        w.__callbacks[id] = cb;
        return id;
      },
      unregisterListener() {},
      async invoke(cmd: string, args: any = {}, options: any = {}) {
        w.__invoked.push(cmd);
        if (opts.commands && cmd in opts.commands) return opts.commands[cmd];
        switch (cmd) {
          case "plugin:dialog|open":
            return w.__pickedPaths ?? null;
          case "plugin:dialog|save":
            throw new Error(
              "Unexpected Save As: the imported file must keep its disk path",
            );
          case "resolve_dropped_file_paths":
            return w.__droppedPaths ?? [];
          case "plugin:fs|write_file": {
            const path = decodeURIComponent(options.headers.path);
            w.__writtenPaths = [...(w.__writtenPaths ?? []), path];
            w.__disk[path] = {
              bytes: Array.from(args),
              modifiedMs: Date.now(),
            };
            w.__saveDisk();
            return null;
          }
          case "file_disk_state":
            return stat(args.path);
          case "plugin:fs|read_file": {
            const e = w.__disk[args.path];
            if (!e) throw new Error(`ENOENT ${args.path}`);
            return e.bytes;
          }
          case "watch_disk_paths":
          case "unwatch_disk_paths":
            return null;

          case "plugin:http|fetch": {
            const rid = nextRid++;
            httpReqs[rid] = args.clientConfig;
            return rid;
          }
          case "plugin:http|fetch_send": {
            const cfg = httpReqs[args.rid];
            const res = await window.fetch(cfg.url, {
              method: cfg.method,
              headers: cfg.headers,
              body: cfg.data ? new Uint8Array(cfg.data) : undefined,
            });
            const bodyRid = nextRid++;
            httpRes[bodyRid] = {
              body: new Uint8Array(await res.arrayBuffer()),
              read: false,
            };
            return {
              status: res.status,
              statusText: res.statusText,
              url: res.url,
              headers: Array.from(res.headers.entries()),
              rid: bodyRid,
            };
          }
          case "plugin:http|fetch_read_body": {
            const entry = httpRes[args.rid];
            if (!entry || entry.read) return [1]; // terminator: stream closed
            entry.read = true;
            return [...entry.body, 0]; // 0 = more may follow
          }
          case "plugin:http|fetch_cancel":
          case "plugin:http|fetch_cancel_body":
            return null;

          case "plugin:event|listen":
            w.__listeners[args.event] = args.handler;
            return args.handler;
          case "plugin:event|unlisten":
            return null;

          case "get_backend_port":
            return 8080;
          case "pop_opened_files": {
            const paths = w.__openedPaths ?? [];
            w.__openedPaths = [];
            return paths;
          }
          // Rust's non-destructive read of the same queue.
          case "get_opened_files":
            return [...(w.__openedPaths ?? [])];
          case "pop_window_file_ids":
            return [];
          case "plugin:dialog|message":
            (w.__dialogs ??= []).push(args);
            return w.__dialogAnswer ?? null;
          case "plugin:window|destroy":
            w.__destroyed = true;
            return null;
          case "get_desktop_os":
            return "windows";
          case "get_app_version":
            return "2.14.0";
          case "is_first_launch":
            return false;
          case "is_default_pdf_handler":
            return true;
          case "can_install_updates":
            return false;
          case "get_update_mode":
            return "manual";
          case "get_connection_config":
            return (
              opts.connection ?? {
                mode: "local",
                serverUrl: null,
                setupCompleted: true,
              }
            );
          default:
            return null;
        }
      },
    };

    // `unlisten()` goes through this object, not __TAURI_INTERNALS__.
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener(event: string, eventId: number) {
        if (w.__listeners[event] === eventId) delete w.__listeners[event];
      },
    };

    /** Fire a watcher event at the app, as the Rust side would. */
    w.__emitDisk = (paths: string[]) => {
      const handler = w.__listeners["disk-files-changed"];
      if (handler && w.__callbacks[handler]) {
        w.__callbacks[handler]({
          event: "disk-files-changed",
          id: 1,
          payload: { paths },
        });
      }
    };
  }, options);

  // The fake bundled backend stands in for the real one's static /fonts route,
  // including the CORS header its webview fetches rely on.
  const fontsDir = path.resolve(
    import.meta.dirname,
    "../../../../../../app/core/src/main/resources/static/fonts",
  );
  await page.route("http://127.0.0.1:8080/fonts/**", async (route) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    let name = "";
    try {
      name = decodeURIComponent(
        new URL(route.request().url()).pathname.slice("/fonts/".length),
      );
    } catch {
      await route.fulfill({ status: 404, headers: cors });
      return;
    }
    const file = path.resolve(fontsDir, name);
    if (
      !name ||
      name.includes("/") ||
      name.includes("\\") ||
      !file.startsWith(`${fontsDir}${path.sep}`) ||
      !/\.(ttf|otf|woff2)$/i.test(name)
    ) {
      await route.fulfill({ status: 404, headers: cors });
      return;
    }
    try {
      const body = fs.readFileSync(file);
      let contentType = "font/ttf";
      if (name.endsWith(".otf")) contentType = "font/otf";
      else if (name.endsWith(".woff2")) contentType = "font/woff2";
      await route.fulfill({
        status: 200,
        headers: {
          ...cors,
          "content-type": contentType,
          "cache-control": "no-cache",
        },
        body,
      });
    } catch {
      await route.fulfill({ status: 404, headers: cors });
    }
  });
}

export async function setDisk(page: Page, disk: Record<string, DiskEntry>) {
  await page.evaluate((d) => {
    const w = window as any;
    w.__disk = d;
    w.__saveDisk();
  }, disk);
}

/** Remove one path, as an external delete would. */
export async function deleteOnDisk(page: Page, p: string) {
  await page.evaluate((path) => {
    const w = window as any;
    delete w.__disk[path];
    w.__saveDisk();
  }, p);
}

/** Overwrite a path with different bytes and a newer mtime. */
export async function editOnDisk(page: Page, p: string, bytes: number[]) {
  await page.evaluate(
    ({ path, b }) => {
      const w = window as any;
      w.__disk[path] = { bytes: b, modifiedMs: 1_800_000_000_000 };
      w.__saveDisk();
    },
    { path: p, b: bytes },
  );
}

export async function emitWatch(page: Page, paths: string[]) {
  await page.evaluate((p) => (window as any).__emitDisk(p), paths);
}

/** Write file records straight into IndexedDB, as an earlier session would. */
export async function seedFiles(page: Page, files: SeedFile[]) {
  await page.evaluate(async (seed: SeedFile[]) => {
    const open = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("stirling-pdf-files");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () =>
          reject(req.error ?? new Error("indexedDB.open failed"));
      });
    let db: IDBDatabase = await open();
    for (let i = 0; i < 100 && !db.objectStoreNames.contains("files"); i++) {
      db.close();
      await new Promise((r) => setTimeout(r, 100));
      db = await open();
    }
    if (!db.objectStoreNames.contains("files")) {
      throw new Error("the app never created the files store");
    }
    const tx = db.transaction(["files"], "readwrite");
    const store = tx.objectStore("files");
    store.clear();
    for (const f of seed) {
      const bytes = new Uint8Array(f.bytes);
      const baseline = f.baseline ?? {
        size: bytes.length,
        modifiedMs: (window as any).__disk[f.path]?.modifiedMs ?? 0,
      };
      store.put({
        id: f.id,
        fileId: f.id,
        name: f.name,
        type: "application/pdf",
        size: bytes.length,
        lastModified: baseline.modifiedMs,
        createdAt: Date.now(),
        data: bytes.buffer,
        quickKey: `${f.name}|${bytes.length}|${baseline.modifiedMs}`,
        isLeaf: f.isLeaf ?? true,
        versionNumber: f.versionNumber ?? 1,
        originalFileId: f.originalFileId ?? f.id,
        parentFileId: f.parentFileId,
        toolHistory: [],
        localFilePath: f.path,
        diskSyncedSize: baseline.size,
        diskSyncedModifiedMs: baseline.modifiedMs,
        isDirty: f.isDirty ?? undefined,
      });
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(null);
      const fail = (what: string) => () =>
        reject(
          new Error(
            `${what}: ${tx.error?.name ?? "no error"} ${tx.error?.message ?? ""}`,
          ),
        );
      tx.onerror = fail("transaction failed");
      tx.onabort = fail("transaction aborted");
    });
    db.close();
  }, files);
}

/** The desktop profile opens onto a welcome carousel and a sign-in prompt. */

export async function dismissModals(page: Page) {
  for (let i = 0; i < 8; i++) {
    // Scope to the modal: the window chrome also has a Close control but cannot dismiss overlays.
    const inDialog = page
      .getByRole("dialog")
      .getByRole("button", { name: "Close" })
      .first();
    const close =
      (await inDialog.count()) > 0
        ? inDialog
        : page.locator('[aria-label="Close"]:visible').first();
    if ((await close.count()) === 0) break;
    await close.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(250);
  }
  // Escape leaves the library, so dismiss overlays with their own controls.
  await page.waitForTimeout(300);
}

export async function openCard(page: Page, name: string) {
  // Sidebar matches navigate without opening the file; target the grid card.
  const card = page
    .locator(".files-page-card", { hasText: name.replace(/\.pdf$/, "") })
    .first();
  await card.scrollIntoViewIfNeeded();
  await card.dblclick();
  // Wait for the workbench to actually take the file, not just for the route to
  // change - otherwise the capture can fire on an empty workbench.
  await page
    .getByRole("button", { name: /Open Files/i })
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
  // Disk reads reparse the document; wait for rendering as well as the route change.
  await page
    .getByText(/Loading tool/i)
    .waitFor({ state: "detached", timeout: 20_000 })
    .catch(() => {});
  await page.waitForTimeout(1200);
}

export async function gotoFiles(page: Page) {
  await page.goto("/files?view=recent");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);
}

/** Stage disk contents and stored records, then navigate so the app re-reads
 *  IndexedDB cold. Always ends on the file list with onboarding dismissed. */
export async function stage(
  page: Page,
  disk: Record<string, DiskEntry>,
  files: SeedFile[],
) {
  await setDisk(page, disk);
  await seedFiles(page, files);
  await gotoFiles(page);
  await dismissModals(page);
  await page.waitForTimeout(1200);
}
