import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import {
  installTauri,
  dismissModals,
  setDisk,
} from "@editor/tests/helpers/tauriDiskStub";

const PATH = "C:/Docs/report.pdf";
const BYTES = Array.from(
  fs.readFileSync(
    path.resolve(
      "src/editor/core/tests/test-fixtures/annotation-text-sample.pdf",
    ),
  ),
);
const MTIME = 1_700_000_000_000;

test.use({ autoGoto: false });

async function storedLinks(page: Page) {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open("stirling-pdf-files");
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("file_metadata")) {
            db.close();
            resolve([]);
            return;
          }
          const read = db
            .transaction("file_metadata")
            .objectStore("file_metadata")
            .getAll();
          read.onsuccess = () => {
            resolve(
              read.result.map(({ name, localFilePath, diskSyncedSize }) => ({
                name,
                localFilePath,
                diskSyncedSize,
              })),
            );
            db.close();
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
        request.onerror = () => reject(request.error);
      }),
  );
}

async function expectLinked(page: Page) {
  await expect
    .poll(() => storedLinks(page))
    .toEqual([
      { name: "report.pdf", localFilePath: PATH, diskSyncedSize: BYTES.length },
    ]);
}

// Save leaves a file alone when its disk copy is already current, so a save
// in place needs an unsaved change to write.
async function markStoredFileUnsaved(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("stirling-pdf-files");
        request.onsuccess = () => {
          const db = request.result;
          const store = db
            .transaction("file_metadata", "readwrite")
            .objectStore("file_metadata");
          const read = store.getAll();
          read.onsuccess = () => {
            for (const record of read.result)
              store.put({ ...record, isDirty: true });
            store.transaction.oncomplete = () => {
              db.close();
              resolve();
            };
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
        request.onerror = () => reject(request.error);
      }),
  );
}

test.beforeEach(async ({ page }) => {
  await installTauri(page);
  await page.goto("/editor");
  await dismissModals(page);
  await setDisk(page, { [PATH]: { bytes: BYTES, modifiedMs: MTIME } });
  await page.evaluate((path) => {
    Object.assign(window, { __pickedPaths: [path], __droppedPaths: [path] });
  }, PATH);
});

test("the sidebar native picker keeps its path after reload and saves in place", async ({
  page,
}) => {
  await page.getByTestId("files-button").click();
  await expectLinked(page);
  await expect(page.locator(".file-sidebar-file-item")).toHaveCount(1);
  await markStoredFileUnsaved(page);
  await page.reload();
  await dismissModals(page);
  await expectLinked(page);
  await expect(page.locator(".file-sidebar-file-item")).toHaveCount(1);
  await expect(page.locator('[data-page-index="0"]').first()).toBeVisible({
    timeout: 30_000,
  });
  await page.keyboard.press("Control+s");
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "__writtenPaths")))
    .toEqual([PATH]);
});

test("the Files page upload uses the native picker", async ({ page }) => {
  await page.getByTestId("my-files-button").click();
  // Recents is read-only; the upload CTA lives in the library view.
  await page
    .getByRole("navigation", { name: "File sources", exact: true })
    .getByRole("button", { name: /^(Stirling library|Local files)$/ })
    .click();
  await page
    .getByRole("button", { name: "Upload files", exact: true })
    .first()
    .click();
  await expectLinked(page);
});

test("the sidebar add button uses the native picker", async ({ page }) => {
  await page.getByTestId("pdf-library-add-files").click();
  await page.getByTestId("add-files-from-computer").click();
  await expectLinked(page);
});

test("a Finder-open event stores the link during import", async ({ page }) => {
  // The editor mounts after the startup auth check; until then Rust keeps the queue.
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, "__listeners")["files-changed"]),
    )
    .toBeDefined();
  await page.evaluate((path) => {
    Reflect.set(window, "__openedPaths", [path]);
    const callbacks = Reflect.get(window, "__callbacks");
    const listeners = Reflect.get(window, "__listeners");
    callbacks[listeners["files-changed"]]({
      event: "files-changed",
      payload: null,
    });
  }, PATH);
  await expectLinked(page);
});

for (const timing of ["reload", "running"] as const) {
  test(`an OS-opened file joins existing files when ${timing}`, async ({
    page,
  }) => {
    await page.getByTestId("files-button").click();
    await expectLinked(page);
    await expect(
      page.getByRole("button", { name: "Close viewer", exact: true }),
    ).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(
              sessionStorage.getItem("stirling.workbench.session") ?? "{}",
            ).fileIds?.length,
        ),
      )
      .toBe(1);

    const incomingPath = "C:/Docs/incoming.pdf";
    await setDisk(page, {
      [PATH]: { bytes: BYTES, modifiedMs: MTIME },
      [incomingPath]: { bytes: BYTES, modifiedMs: MTIME },
    });
    if (timing === "reload") {
      await page.addInitScript(
        (path) => Reflect.set(window, "__openedPaths", [path]),
        incomingPath,
      );
      await page.reload();
      await dismissModals(page);
    } else {
      await page.evaluate((path) => {
        Reflect.set(window, "__openedPaths", [path]);
        const callbacks = Reflect.get(window, "__callbacks");
        const listeners = Reflect.get(window, "__listeners");
        callbacks[listeners["files-changed"]]({
          event: "files-changed",
          payload: null,
        });
      }, incomingPath);
    }

    await expect(page.locator(".file-sidebar-file-item")).toHaveCount(2);
    await expect(page.locator(".file-sidebar-file-item.selected")).toHaveCount(
      2,
    );
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(
              sessionStorage.getItem("stirling.workbench.session") ?? "{}",
            ).fileIds?.length,
        ),
      )
      .toBe(2);
  });
}

test("an HTML file drop imports the native path", async ({ page }) => {
  await page.locator(".file-sidebar").evaluate(
    (node, { bytes, mtime }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File([new Uint8Array(bytes)], "report.pdf", {
          type: "application/pdf",
          lastModified: mtime,
        }),
      );
      node.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      );
    },
    { bytes: BYTES, mtime: MTIME },
  );
  await expectLinked(page);
});
