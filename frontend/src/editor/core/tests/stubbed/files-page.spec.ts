import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { readFileSync } from "node:fs";
import type { Locator, Page, Route } from "@playwright/test";
import { DATABASE_CONFIGS } from "@editor/services/indexedDBManager";
import { mockAppApis } from "@editor/tests/helpers/api-stubs";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";

/** Stubbed coverage for the /files page UI invariants. */

interface SeedFile {
  id: string;
  name: string;
  remoteStorageId: number | null;
  remoteSharedViaLink?: boolean;
  folderId?: string;
  versionNumber?: number;
  toolHistory?: Array<{ toolId: string; timestamp: number }>;
  /** Desktop disk link; with isDirty, edits not yet saved back to disk. */
  localFilePath?: string;
  isDirty?: boolean;
  /** Defaults to the seed time; earlier means local edits newer than the cloud copy. */
  remoteStorageUpdatedAt?: number;
}

/** Seed IDB + register the cloud entries with the server stub. */
interface SeedFolder {
  id: string;
  name: string;
  parentFolderId?: string;
}

async function seedFiles(
  page: Page,
  files: SeedFile[],
  // Browser-owned folders, seeded in the same open: a server folder needs an
  // authenticated sync the stubbed app never runs.
  virtualFolders: SeedFolder[] = [],
) {
  // Build the server-side view from the cloud entries so reconcileServerFiles
  // sees them as still-existing on the server (otherwise they get detached).
  const serverFiles = files
    .filter((f) => f.remoteStorageId != null && !f.remoteSharedViaLink)
    .map((f) => ({
      id: f.remoteStorageId,
      fileName: f.name,
      contentType: "application/pdf",
      sizeBytes: 1024,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      owner: "testuser",
      ownedByCurrentUser: true,
      accessRole: "owner",
      shareLinks: [],
      filePurpose: "generic",
      folderId: null,
    }));
  await page.route("**/api/v1/storage/files", (route: Route) =>
    route.fulfill({ json: serverFiles }),
  );
  await page.addInitScript(
    ({ records, vFolders, dbVersion }) => {
      const open = window.indexedDB.open("stirling-pdf-files", dbVersion);
      open.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        // Create both `files` and `folders` stores on this DB.
        if (!db.objectStoreNames.contains("files")) {
          const store = db.createObjectStore("files", { keyPath: "id" });
          store.createIndex("name", "name", { unique: false });
          store.createIndex("folderId", "folderId", { unique: false });
          store.createIndex("originalFileId", "originalFileId", {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains("folders")) {
          const fStore = db.createObjectStore("folders", { keyPath: "id" });
          fStore.createIndex("parentFolderId", "parentFolderId", {
            unique: false,
          });
          fStore.createIndex("name", "name", { unique: false });
        }
        if (!db.objectStoreNames.contains("virtual_folders")) {
          const vStore = db.createObjectStore("virtual_folders", {
            keyPath: "id",
          });
          vStore.createIndex("parentFolderId", "parentFolderId", {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains("local_folders")) {
          db.createObjectStore("local_folders", { keyPath: "id" });
        }
      };
      open.onsuccess = () => {
        const db = open.result;
        // Yield the connection if the app ever needs to upgrade, and drop it
        // once the writes commit, so the seed never blocks the app's open.
        db.onversionchange = () => db.close();
        const tx = db.transaction(["files", "virtual_folders"], "readwrite");
        const store = tx.objectStore("files");
        const now = Date.now();
        for (const folder of vFolders) {
          tx.objectStore("virtual_folders").put({
            id: folder.id,
            kind: "virtual",
            name: folder.name,
            parentFolderId: folder.parentFolderId ?? null,
            createdAt: now,
            updatedAt: now,
          });
        }
        for (const f of records) {
          let owned: boolean | null = f.remoteStorageId ? true : null;
          if (f.remoteSharedViaLink) owned = false;
          store.put({
            id: f.id,
            fileId: f.id,
            quickKey: f.id,
            name: f.name,
            type: "application/pdf",
            size: 1024,
            lastModified: now,
            createdAt: now,
            // Placeholder; opening would need real bytes.
            data: new ArrayBuffer(8),
            thumbnail: null,
            isLeaf: true,
            versionNumber: f.versionNumber ?? 1,
            originalFileId: f.id,
            parentFileId: null,
            toolHistory: f.toolHistory ?? [],
            folderId: f.folderId ?? null,
            remoteStorageId: f.remoteStorageId,
            remoteStorageUpdatedAt: f.remoteStorageId
              ? (f.remoteStorageUpdatedAt ?? now)
              : null,
            remoteOwnerUsername: owned ? "testuser" : null,
            remoteOwnedByCurrentUser: owned,
            remoteAccessRole: owned ? "owner" : null,
            remoteSharedViaLink: f.remoteSharedViaLink ?? false,
            remoteHasShareLinks: false,
            remoteShareToken: null,
            localFilePath: f.localFilePath,
            isDirty: f.isDirty,
          });
        }
        tx.oncomplete = () => db.close();
      };
    },
    {
      records: files,
      vFolders: virtualFolders,
      dbVersion: DATABASE_CONFIGS.FILES.version,
    },
  );
  return serverFiles;
}

/** Stub the storage + config endpoints hit on mount. */
async function stubStorageApis(
  page: Page,
  opts: { storageEnabled?: boolean; sharingEnabled?: boolean } = {},
): Promise<void> {
  const { storageEnabled = true, sharingEnabled = false } = opts;
  // No enableLogin; setting it would trigger the auth redirect.
  const configPayload = {
    appVersion: "test",
    storageEnabled,
    storageSharingEnabled: sharingEnabled,
    storageShareLinksEnabled: sharingEnabled,
  };
  await page.route("**/api/v1/config/app-config", (route: Route) =>
    route.fulfill({ json: configPayload }),
  );
  await page.route("**/api/v1/config", (route: Route) =>
    route.fulfill({ json: configPayload }),
  );
  await page.route("**/api/v1/storage/folders", (route: Route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/v1/storage/**", (route: Route) =>
    route.fulfill({ json: [] }),
  );
}

/** Open a menu and return the named item from that menu's own dropdown.
 *  Dropdowns stay mounted once opened, so a page-wide role query matches every
 *  menu that has been opened, not the one just clicked. */
async function openMenuItem(
  page: Page,
  trigger: Locator,
  name: RegExp,
): Promise<Locator> {
  await trigger.click();
  const id = await trigger.getAttribute("aria-controls");
  const dropdown = id ? page.locator(`#${id}`) : page.locator("body");
  return dropdown.getByRole("menuitem", { name });
}

/** Waits for an interactive card; skeleton cards also match the general card class. */
async function gotoFilesPage(
  page: Page,
  {
    timeout = 10_000,
    view = "recent",
  }: { timeout?: number; view?: "all" | "recent" } = {},
): Promise<void> {
  await page.goto(view === "recent" ? "/files" : "/files?view=all", {
    waitUntil: "domcontentloaded",
  });
  await expect(
    page.locator(".files-page-card:not(.files-page-skeleton-card)").first(),
  ).toBeVisible({ timeout });
}

test.describe("Files page", () => {
  // Most of these read the library as cards.
  test.use({ filesViewMode: "grid" });

  test.describe("Selection model", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "alpha", name: "alpha.pdf", remoteStorageId: null },
        { id: "bravo", name: "bravo.pdf", remoteStorageId: null },
        { id: "charlie", name: "charlie.pdf", remoteStorageId: null },
        { id: "delta", name: "delta.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    test("plain click selects one file (single-select replaces)", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const cards = page.locator(".files-page-card:not(.is-folder)");
      await cards.nth(0).click();
      await expect(cards.locator(".is-selected")).toHaveCount(0);
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(1);

      // Plain-clicking a different file replaces the selection.
      await cards.nth(1).click();
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(1);
    });

    test("ctrl+click toggles into multi-select mode (sticky)", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const cards = page.locator(".files-page-card:not(.is-folder)");
      await cards.nth(0).click();
      await cards.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(2);

      // In multi-select (2+), plain-click ADDS instead of replacing.
      await cards.nth(2).click();
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(3);

      // Plain-click an already-selected file in multi-mode removes it.
      await cards.nth(0).click();
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(2);
    });

    test("selection highlights cards without checkboxes", async ({ page }) => {
      await gotoFilesPage(page);
      const cards = page.locator(".files-page-card:not(.is-folder)");
      await cards.nth(0).click();
      await cards.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(2);
      await expect(page.locator(".files-page-card-selector")).toHaveCount(0);
    });
  });

  test.describe("Bulk action button visibility", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "local-a", name: "local-a.pdf", remoteStorageId: null },
        { id: "local-b", name: "local-b.pdf", remoteStorageId: null },
        { id: "cloud-a", name: "cloud-a.pdf", remoteStorageId: 1001 },
      ]);
    });
    test.use({ autoGoto: false });

    test("Add to Stirling library hidden when nothing selected", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      await expect(
        page.locator(".files-page-toolbar-bulk-trigger"),
      ).toHaveCount(0);
    });

    test("Add to Stirling library visible when local file selected", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      // Click the local-a card.
      await page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "local-a.pdf" })
        .click();
      // Neither copy is a plain button: the selection's lives behind the
      // Actions menu, the details panel's behind its own overflow menu. Both
      // dropdowns stay mounted once opened, so each is read through the id its
      // own trigger controls.
      await expect(
        page.getByRole("button", { name: /^Add to Stirling library/i }),
      ).toHaveCount(0);
      await expect(
        await openMenuItem(
          page,
          page.locator(
            ".files-page-selection-actions .files-page-toolbar-bulk-trigger",
          ),
          /^Add to Stirling library/i,
        ),
      ).toBeVisible();
      await expect(
        await openMenuItem(
          page,
          page
            .locator(".files-page-details-actions-row")
            .getByRole("button", { name: /^Actions$/i }),
          /^Add to Stirling library/i,
        ),
      ).toBeVisible();
    });

    test("Add to Stirling library hidden when ONLY cloud files selected", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      // Cloud-only selection - nothing to save (already on server).
      await page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "cloud-a.pdf" })
        .click();
      await expect(
        await openMenuItem(
          page,
          page.locator(
            ".files-page-selection-actions .files-page-toolbar-bulk-trigger",
          ),
          /^Add to Stirling library/i,
        ),
      ).toHaveCount(0);
      await expect(
        await openMenuItem(
          page,
          page
            .locator(".files-page-details-actions-row")
            .getByRole("button", { name: /^Actions$/i }),
          /^Add to Stirling library/i,
        ),
      ).toHaveCount(0);
    });

    test("Per-file kebab has Add to Stirling library item for local file", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      // Open the kebab without first selecting.
      const localCard = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "local-a.pdf" });
      await localCard.getByRole("button", { name: /File actions/i }).click();
      await expect(
        page.getByRole("menuitem", { name: /^Add to Stirling library/i }),
      ).toBeVisible();
    });

    test("Per-file kebab hides Add to Stirling library for cloud file", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const cloudCard = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "cloud-a.pdf" });
      await cloudCard.getByRole("button", { name: /File actions/i }).click();
      await expect(
        page.getByRole("menuitem", { name: /^Add to Stirling library/i }),
      ).toHaveCount(0);
    });
  });

  test.describe("Add to Stirling library gating (storage disabled)", () => {
    test.beforeEach(async ({ page }) => {
      // Keep the disabled action discoverable so users know to ask their admin.
      await stubStorageApis(page, { storageEnabled: false });
      await seedFiles(page, [
        { id: "local-a", name: "local-a.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    test("bulk Add to Stirling library is disabled (not hidden) when storage off", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      await page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "local-a.pdf" })
        .click();
      const selectionSave = await openMenuItem(
        page,
        page.locator(
          ".files-page-selection-actions .files-page-toolbar-bulk-trigger",
        ),
        /^Add to Stirling library/i,
      );
      await expect(selectionSave).toBeVisible();
      await expect(selectionSave).toBeDisabled();

      const panelSave = await openMenuItem(
        page,
        page
          .locator(".files-page-details-actions-row")
          .getByRole("button", { name: /^Actions$/i }),
        /^Add to Stirling library/i,
      );
      await expect(panelSave).toBeVisible();
      await expect(panelSave).toBeDisabled();
    });

    test("Update on server is disabled when storage is off", async ({
      page,
    }) => {
      await seedFiles(page, [
        { id: "cloud", name: "cloud.pdf", remoteStorageId: 42 },
      ]);
      await gotoFilesPage(page);
      const actions = page
        .locator(".files-page-card")
        .filter({ hasText: "cloud.pdf" })
        .getByTestId("file-card-actions");
      await expect(
        await openMenuItem(page, actions, /Update on server/i),
      ).toBeDisabled();
    });

    test("per-file kebab Add to Stirling library is disabled (not hidden) when storage off", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const localCard = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "local-a.pdf" });
      await localCard.getByRole("button", { name: /File actions/i }).click();
      const item = page.getByRole("menuitem", {
        name: /^Add to Stirling library/i,
      });
      await expect(item).toBeVisible();
      await expect(item).toBeDisabled();
    });
  });

  test.describe("Upload behaviour", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "seed", name: "seed.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    test("upload on /files page doesn't navigate the user away", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      // Write to the hidden file input directly.
      const tinyPdf = Buffer.from("%PDF-1.4\n%%EOF", "utf8");
      const input = page.locator('input[data-testid="file-input"]').first();
      if ((await input.count()) === 0) {
        test.skip(
          true,
          "No file-input testid on this build - upload entry-point selector drifted",
        );
      }
      await input.setInputFiles({
        name: "upload-test.pdf",
        mimeType: "application/pdf",
        buffer: tinyPdf,
      });
      // Upload must leave the user on /files.
      await page.waitForTimeout(500);
      await expect(page).toHaveURL(/\/files/);
    });
  });

  test.describe("Already-active file handling", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "active-test", name: "active-test.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    test("Add to workspace on already-active file navigates without crash", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const card = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "active-test.pdf" });
      await card.click();
      // First Add to workspace; routes to viewer.
      await page
        .getByRole("button", { name: /Add to workspace/i })
        .first()
        .click();
      await expect(page).not.toHaveURL(/\/files/, { timeout: 3_000 });

      // Re-add the now-active file; activation branches on requested stubs.
      await page.goto("/files?view=recent", { waitUntil: "domcontentloaded" });
      const card2 = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "active-test.pdf" });
      await expect(card2).toBeVisible({ timeout: 5_000 });
      await card2.click();
      await page
        .getByRole("button", { name: /Add to workspace/i })
        .first()
        .click();
      // Should still navigate away, NOT throw and leave us stuck on /files.
      await expect(page).not.toHaveURL(/\/files/, { timeout: 3_000 });
    });
  });

  test.describe("Opening a file already in the workspace", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "dupe-test", name: "dupe-test.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    /**
     * Opening a file that is already open has nothing to fetch and nothing to add:
     * sending it through materialize-and-add again has no reason to succeed twice.
     */
    test("opens it once, and opening it again neither duplicates nor throws", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const card = () =>
        page
          .locator(".files-page-card:not(.is-folder)")
          .filter({ hasText: "dupe-test.pdf" });

      await card().dblclick();
      await expect(page).not.toHaveURL(/\/files/, { timeout: 5_000 });
      await expect(page.locator(".file-sidebar-file-item")).toHaveCount(1, {
        timeout: 10_000,
      });

      // Back to the library and open the same file again.
      await page.goto("/files?view=recent", { waitUntil: "domcontentloaded" });
      await expect(card()).toBeVisible({ timeout: 10_000 });
      await card().dblclick();
      await expect(page).not.toHaveURL(/\/files/, { timeout: 5_000 });

      // Still one: the workspace holds the file once, and the app is still up.
      await expect(page.locator(".file-sidebar-file-item")).toHaveCount(1, {
        timeout: 10_000,
      });
      await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
    });
  });

  test.describe("Drag-and-drop wiring", () => {
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "drag-test", name: "drag-test.pdf", remoteStorageId: null },
      ]);
    });
    test.use({ autoGoto: false });

    test("imports dropped folders and loose files despite an unreadable entry", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const bytes = Array.from(
        readFileSync(
          new URL("../test-fixtures/form-fields-sample.pdf", import.meta.url),
        ),
      );
      await page.locator(".files-page").evaluate((element, pdfBytes) => {
        const file = (name: string) =>
          new File([new Uint8Array(pdfBytes)], name, {
            type: "application/pdf",
          });
        const fileEntry = (name: string) => ({
          isFile: true,
          file: (resolve: (value: File) => void) => resolve(file(name)),
        });
        const directory = (batches: object[][]) => ({
          isDirectory: true,
          createReader: () => ({
            readEntries: (resolve: (entries: object[]) => void) =>
              setTimeout(() => resolve(batches.shift() ?? []), 0),
          }),
        });
        const folder = directory([
          [
            directory([[fileEntry("nested.pdf")]]),
            {
              isFile: true,
              name: "unreadable.pdf",
              file: (_resolve: unknown, reject: (error: Error) => void) =>
                reject(new Error("Access denied")),
            },
          ],
          [fileEntry("later-batch.pdf")],
        ]);
        const loose = file("loose.pdf");
        element.dispatchEvent(
          Object.assign(
            new Event("drop", { bubbles: true, cancelable: true }),
            {
              dataTransfer: {
                types: ["Files"],
                files: [loose],
                items: [
                  { kind: "file", webkitGetAsEntry: () => folder },
                  { kind: "file", getAsFile: () => loose },
                ],
              },
            },
          ),
        );
      }, bytes);

      await expect(
        page.getByText("unreadable.pdf: Access denied"),
      ).toBeVisible();
      const cards = page.locator(".files-page-card:not(.is-folder)");
      for (const name of ["nested.pdf", "later-batch.pdf", "loose.pdf"]) {
        await expect(cards.filter({ hasText: name })).toBeVisible({
          timeout: 15_000,
        });
      }
      await expect(cards).toHaveCount(4);
      await expect(page).toHaveURL(/\/files$/);
    });

    test("card thumbnail <img> is not natively draggable", async ({ page }) => {
      // draggable={false} keeps the card's onDragStart as drag authority.
      await gotoFilesPage(page);
      const thumbImg = page.locator(".files-page-card-thumb img").first();
      if ((await thumbImg.count()) === 0) {
        test.skip(
          true,
          "Seeded files have no thumbnailUrl so the <img> branch isn't rendered - drag-hijack regression can't surface",
        );
      }
      await expect(thumbImg).toHaveAttribute("draggable", "false");
    });
  });

  test.describe("Mobile details drawer", () => {
    test.use({
      autoGoto: false,
      viewport: { width: 500, height: 900 },
    });

    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "phone-a", name: "phone-a.pdf", remoteStorageId: null },
        { id: "phone-b", name: "phone-b.pdf", remoteStorageId: null },
      ]);
    });

    test("drawer does NOT auto-open on file selection", async ({ page }) => {
      // Drawer is button-triggered only.
      await gotoFilesPage(page);
      await page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "phone-a.pdf" })
        .click();
      // No drawer overlay should be present.
      await expect(page.locator(".mantine-Drawer-content")).toHaveCount(0);
    });

    test("Show details button opens drawer with file info", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      await page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "phone-a.pdf" })
        .click();
      // On a phone a selection swaps the toolbar for a contextual bar, so the
      // bulk actions - Show details among them - live behind one trigger.
      await page.locator(".files-page-toolbar-bulk-trigger").click();
      await page.getByRole("menuitem", { name: /Show details/i }).click();
      // Drawer opens, file name shown inside it.
      await expect(page.locator(".mantine-Drawer-content")).toBeVisible({
        timeout: 3_000,
      });
      await expect(
        page.locator(".mantine-Drawer-content").getByText("phone-a.pdf"),
      ).toBeVisible();
    });

    test("multi-select still works while drawer is closed", async ({
      page,
    }) => {
      await gotoFilesPage(page);
      const cards = page.locator(".files-page-card:not(.is-folder)");
      await cards.nth(0).click();
      // Drawer stays closed so the second click reaches the card.
      await cards.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await expect(page.locator(".files-page-card.is-selected")).toHaveCount(2);
    });
  });

  test.describe("Empty-state CTAs", () => {
    test.use({ autoGoto: false });

    test("renders Upload + New folder CTAs when grid is empty", async ({
      page,
    }) => {
      await stubStorageApis(page);
      // No seedFiles - grid is empty so EmptyState renders.
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      // Wait for the empty state itself rather than card visibility -
      // gotoFilesPage's card-visibility wait would time out here.
      await expect(page.locator(".files-page-empty")).toBeVisible({
        timeout: 5_000,
      });
      // Both CTAs centered in the grid area where the eye lands.
      await expect(
        page
          .locator(".files-page-empty-actions")
          .getByRole("button", { name: /Upload files/i }),
      ).toBeVisible();
      await expect(
        page
          .locator(".files-page-empty-actions")
          .getByRole("button", { name: /New folder/i }),
      ).toBeVisible();
    });

    test("New folder CTA is disabled when storage isn't reachable", async ({
      page,
    }) => {
      // The CTA is the header's control, so it reports the same blocked reason
      // rather than offering a click that cannot land.
      await stubStorageApis(page, { storageEnabled: false });
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      await expect(page.locator(".files-page-empty")).toBeVisible({
        timeout: 5_000,
      });
      const createCta = page
        .locator(".files-page-empty-actions")
        .getByRole("button", { name: /New folder/i });
      await expect(createCta).toBeVisible();
      await expect(createCta).toBeDisabled();
    });
  });

  test.describe("Add to Stirling library", () => {
    test.use({ autoGoto: false, seedJwt: true });

    for (const destination of ["root", "new folder"] as const) {
      test(`uploads to ${destination} after dismissing the picker and keeps Recents open`, async ({
        page,
      }) => {
        await stubStorageApis(page);
        await seedFiles(page, [
          { id: "to-add", name: "to-add.pdf", remoteStorageId: null },
        ]);
        const folder = {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Reports",
          parentFolderId: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        let createdFolder = false;
        await page.route("**/api/v1/storage/folders", async (route) => {
          if (route.request().method() === "POST") {
            expect(route.request().postDataJSON()).toMatchObject({
              name: folder.name,
              parentFolderId: null,
            });
            createdFolder = true;
            await route.fulfill({ json: folder });
          } else {
            await route.fulfill({ json: createdFolder ? [folder] : [] });
          }
        });
        const storedFile = {
          id: 1001,
          fileName: "to-add.pdf",
          contentType: "application/pdf",
          sizeBytes: 1024,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          owner: "testuser",
          ownedByCurrentUser: true,
          accessRole: "owner",
          shareLinks: [],
          filePurpose: "generic",
          folderId: destination === "root" ? null : folder.id,
        };
        let finishUpload!: () => void;
        const uploadGate = new Promise<void>((resolve) => {
          finishUpload = resolve;
        });
        let uploaded = false;
        await page.route("**/api/v1/storage/files", async (route) => {
          if (route.request().method() === "POST") {
            await uploadGate;
            uploaded = true;
            await route.fulfill({ json: storedFile });
          } else {
            await route.fulfill({ json: uploaded ? [storedFile] : [] });
          }
        });
        await page.route("**/api/v1/storage/files/folder", (route) =>
          route.fulfill({
            json: { movedFileIds: [storedFile.id], skippedFileIds: [] },
          }),
        );

        await gotoFilesPage(page);
        const card = page
          .locator(".files-page-card:not(.is-folder)")
          .filter({ hasText: "to-add.pdf" });
        await card.getByRole("button", { name: /File actions/i }).click();
        await expect(
          page.getByRole("menuitem", { name: /Move to/i }),
        ).toHaveCount(0);
        await page
          .getByRole("menuitem", { name: /Add to Stirling library/i })
          .click();
        const picker = page.getByRole("dialog").filter({
          has: page.getByRole("button", { name: "Add here", exact: true }),
        });
        await expect(picker).toBeVisible();
        if (destination === "new folder") {
          await picker
            .getByRole("button", { name: "New folder", exact: true })
            .click();
          const createDialog = page.getByRole("dialog", {
            name: "New folder",
            exact: true,
          });
          await createDialog
            .getByRole("textbox", { name: "Folder name" })
            .fill(folder.name);
          await createDialog
            .getByRole("button", { name: "Create", exact: true })
            .click();
          await expect(createDialog).toBeHidden();
          await expect(
            picker.getByRole("button", { name: folder.name, exact: true }),
          ).toBeVisible();
        }

        const uploadRequest = page.waitForRequest(
          (request) =>
            request.url().endsWith("/api/v1/storage/files") &&
            request.method() === "POST",
        );
        const placement = page.waitForRequest("**/api/v1/storage/files/folder");
        try {
          await picker
            .getByRole("button", { name: "Add here", exact: true })
            .click();
          await uploadRequest;
          await expect(picker).toBeHidden();
          expect(uploaded).toBe(false);
          await expect(page).toHaveURL(/\/files$/);
        } finally {
          finishUpload();
        }
        expect((await placement).postDataJSON()).toEqual({
          folderId: storedFile.folderId,
          fileIds: [storedFile.id],
        });
        await card.getByRole("button", { name: /File actions/i }).click();
        await expect(
          page.getByRole("menuitem", { name: /Move to/i }),
        ).toBeVisible();
        await expect(
          page.getByRole("menuitem", { name: /Add to Stirling library/i }),
        ).toHaveCount(0);
        await expect(page).toHaveURL(/\/files$/);
      });
    }
  });

  test.describe("Move dialog inline create-folder", () => {
    // The inline create-folder affordance is gated on `serverReachable`, which
    // only flips true once a confirmed, non-anonymous user triggers the folder
    // pull (see FolderContext). Seed a JWT so the stubbed session is logged-in.
    test.use({ autoGoto: false, seedJwt: true });

    test("Move dialog shows Create new folder affordance", async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "to-move", name: "to-move.pdf", remoteStorageId: 1001 },
      ]);
      await gotoFilesPage(page);
      // Open the move dialog via the per-file kebab.
      const card = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "to-move.pdf" });
      await card.getByRole("button", { name: /File actions/i }).click();
      await page.getByRole("menuitem", { name: /Move to/i }).click();
      await expect(
        page.getByRole("button", { name: /Create new folder/i }),
      ).toBeVisible();
    });
  });

  test.describe("Side-rail integration with /files", () => {
    test.use({ autoGoto: false });

    test("Rail New folder button visible on /files", async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "alpha", name: "alpha.pdf", remoteStorageId: null },
      ]);
      await gotoFilesPage(page);
      // The extra action is the only thing with this testid.
      await expect(
        page.locator('[data-testid="files-rail-new-folder"]'),
      ).toBeVisible();
    });
  });

  test.describe("Server file sync", () => {
    test.use({ autoGoto: false });

    test("updates a renamed library file under its existing server ID", async ({
      page,
      browser,
    }) => {
      await stubStorageApis(page);
      const [stored] = await seedFiles(page, [
        { id: "report", name: "report.pdf", remoteStorageId: 42 },
      ]);
      const updates: string[] = [];
      await page.route("**/api/v1/storage/files/42", async (route) => {
        const request = route.request();
        expect(request.method()).toBe("PUT");
        const form = await new Response(
          new Uint8Array(request.postDataBuffer()!),
          {
            headers: request.headers(),
          },
        ).formData();
        stored.fileName = (form.get("file") as File).name;
        updates.push(stored.fileName);
        await route.fulfill({ json: stored });
      });
      await gotoFilesPage(page, { view: "all" });
      const actions = page.getByRole("button", { name: /File actions/i });
      await (await openMenuItem(page, actions, /^Rename$/)).click();
      await page.getByLabel("File name").fill("annual report");
      await page.getByRole("button", { name: "Rename" }).click();
      await expect(page.locator(".files-page-card")).toContainText(
        "annual report.pdf",
      );
      await (await openMenuItem(page, actions, /Update on server/i)).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("annual report.pdf");
      expect(updates).toEqual([]);
      await dialog.getByRole("button", { name: /Update on server/i }).click();
      await expect(dialog).toBeHidden();
      expect(updates).toEqual(["annual report.pdf"]);

      const fresh = await browser.newPage();
      try {
        await mockAppApis(fresh);
        await stubStorageApis(fresh);
        await fresh.route("**/api/v1/storage/files", (route) =>
          route.fulfill({ json: [stored] }),
        );
        await fresh.goto("/files?view=all");
        await expect(
          fresh.getByText("annual report.pdf", { exact: true }),
        ).toBeVisible();
      } finally {
        await fresh.close();
      }
    });

    for (const remoteStorageId of [null, 42]) {
      test(`link import with server ID ${remoteStorageId} keeps its file actions`, async ({
        page,
      }) => {
        await stubStorageApis(page);
        await seedFiles(page, [
          {
            id: "link",
            name: "link.pdf",
            remoteStorageId,
            remoteSharedViaLink: true,
          },
        ]);
        await gotoFilesPage(page, { view: "all" });
        await page.getByTestId("file-card-actions").click();
        await expect(page.getByTestId("file-menu-rename")).toBeVisible();
        await expect(
          page.getByRole("menuitem", { name: /Update on server/i }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("menuitem", { name: /^Add to Stirling library/i }),
        ).toHaveCount(remoteStorageId == null ? 1 : 0);
      });
    }

    test("a link import cannot update a file the server lists as owned", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        {
          id: "link",
          name: "link.pdf",
          remoteStorageId: 42,
          remoteSharedViaLink: true,
        },
      ]);
      await page.route("**/api/v1/storage/files", (route) =>
        route.fulfill({
          json: [
            { id: 42, fileName: "link.pdf", ownedByCurrentUser: true },
            { id: 43, fileName: "server-only.pdf", ownedByCurrentUser: true },
          ],
        }),
      );
      await gotoFilesPage(page, { view: "all" });
      // The cached link renders before sync. Only the server listing supplies this second file.
      await expect(
        page.getByText("server-only.pdf", { exact: true }),
      ).toBeVisible();
      const card = page
        .locator(".files-page-card")
        .filter({ hasText: "link.pdf" });
      await card.getByTestId("file-card-actions").click();
      await expect(page.getByTestId("file-menu-rename")).toBeVisible();
      await expect(
        page.getByRole("menuitem", { name: /Update on server/i }),
      ).toHaveCount(0);
    });

    test("a shared copy cannot update the owner's file", async ({ page }) => {
      await stubStorageApis(page);
      const [shared] = await seedFiles(page, [
        { id: "local-copy", name: "shared.pdf", remoteStorageId: 42 },
      ]);
      shared.ownedByCurrentUser = false;
      shared.accessRole = "viewer";
      shared.owner = "alice";
      await gotoFilesPage(page, { view: "all" });
      await page.getByTestId("file-card-actions").click();
      await expect(page.getByTestId("file-menu-rename")).toBeVisible();
      await expect(
        page.getByRole("menuitem", { name: /Update on server/i }),
      ).toHaveCount(0);
    });

    test("Server-only file downloads bytes when opened", async ({ page }) => {
      await stubStorageApis(page);
      const REMOTE_ID = 9001;
      await page.route("**/api/v1/storage/files", (route: Route) =>
        route.fulfill({
          json: [
            {
              id: REMOTE_ID,
              fileName: "cross-browser.pdf",
              contentType: "application/pdf",
              sizeBytes: 4096,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              owner: "testuser",
              ownedByCurrentUser: true,
              accessRole: "owner",
              shareLinks: [],
              filePurpose: "generic",
              folderId: null,
            },
          ],
        }),
      );
      let downloadHit = false;
      await page.route(
        `**/api/v1/storage/files/${REMOTE_ID}/download`,
        (route: Route) => {
          downloadHit = true;
          route.fulfill({
            status: 200,
            headers: {
              "content-type": "application/pdf",
              "content-disposition": 'attachment; filename="cross-browser.pdf"',
            },
            body: Buffer.from("%PDF-1.4\n%%EOF", "utf8"),
          });
        },
      );
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      const card = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "cross-browser.pdf" });
      await expect(card).toBeVisible({ timeout: 5_000 });
      // Open via Add to workspace (kebab > Add to workspace).
      await card.getByRole("button", { name: /File actions/i }).click();
      await expect(page.getByTestId("file-menu-rename")).toBeVisible();
      await expect(
        page.getByRole("menuitem", { name: /Update on server/i }),
      ).toHaveCount(0);
      await page.getByRole("menuitem", { name: /Add to workspace/i }).click();
      // The materializer should have hit the download endpoint and
      // routed the user to the viewer (the editor).
      await expect(page).toHaveURL(/\/editor(\?|$)/, { timeout: 5_000 });
      expect(downloadHit).toBe(true);
    });

    test("Shared-link file appears in /files and materializes on open", async ({
      page,
    }) => {
      await stubStorageApis(page, { sharingEnabled: true });
      const SHARE_TOKEN = "tok-abc-123";
      // Owner-side listing has no entry for the shared file.
      await page.route("**/api/v1/storage/files", (route: Route) =>
        route.fulfill({ json: [] }),
      );
      await page.route(
        "**/api/v1/storage/share-links/accessed",
        (route: Route) =>
          route.fulfill({
            json: [
              {
                shareToken: SHARE_TOKEN,
                fileId: 4242,
                fileName: "shared-report.pdf",
                owner: "alice",
                ownedByCurrentUser: false,
                createdAt: new Date().toISOString(),
                lastAccessedAt: new Date().toISOString(),
              },
            ],
          }),
      );
      let shareDownloadHit = false;
      await page.route(
        `**/api/v1/storage/share-links/${SHARE_TOKEN}`,
        (route: Route) => {
          shareDownloadHit = true;
          route.fulfill({
            status: 200,
            headers: {
              "content-type": "application/pdf",
              "content-disposition": 'attachment; filename="shared-report.pdf"',
            },
            body: Buffer.from("%PDF-1.4\n%%EOF", "utf8"),
          });
        },
      );
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      const card = page
        .locator(".files-page-card:not(.is-folder)")
        .filter({ hasText: "shared-report.pdf" });
      await expect(card).toBeVisible({ timeout: 5_000 });
      // Open the card and confirm the share-link download endpoint fires.
      await card.getByRole("button", { name: /File actions/i }).click();
      await page.getByRole("menuitem", { name: /Add to workspace/i }).click();
      await expect(page).toHaveURL(/\/editor(\?|$)/, { timeout: 5_000 });
      expect(shareDownloadHit).toBe(true);
    });

    test("Server-only files appear in /files on a fresh browser", async ({
      page,
    }) => {
      await stubStorageApis(page);
      // No local IDB seed. Override the GET /api/v1/storage/files route
      // to return a file that the server knows about. The /files grid
      // should pull this in via the new sync path.
      await page.route("**/api/v1/storage/files", (route: Route) =>
        route.fulfill({
          json: [
            {
              id: 9001,
              fileName: "cross-browser.pdf",
              contentType: "application/pdf",
              sizeBytes: 4096,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              owner: "testuser",
              ownedByCurrentUser: true,
              accessRole: "owner",
              shareLinks: [],
              filePurpose: "generic",
              folderId: null,
            },
          ],
        }),
      );
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      // The file lands as a synthesised server stub.
      await expect(
        page
          .locator(".files-page-card:not(.is-folder)")
          .filter({ hasText: "cross-browser.pdf" }),
      ).toBeVisible({
        timeout: 5_000,
      });
    });
  });

  test.describe("Folder chrome stability", () => {
    const CHROME_FOLDER = "11111111-2222-4333-8444-555555555561";
    test.use({ autoGoto: false });

    /** The sidebar is sized by the user, not by its contents: a long name has to give
     *  way inside the row rather than push the sidebar wider. */
    test("a long folder name does not widen the file sidebar", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [{ id: "w-1", name: "w-1.pdf", remoteStorageId: null }],
        [
          {
            id: CHROME_FOLDER,
            name: "Quarterly reconciliation attachments 2024 final v3",
          },
        ],
      );
      await gotoFilesPage(page);

      const sidebar = page.locator(".file-sidebar");
      await expect(sidebar).toBeVisible({ timeout: 10_000 });
      await expect(
        page.getByRole("treeitem", { name: /Quarterly/i }),
      ).toBeVisible();

      const width = await sidebar.evaluate(
        (el) => el.getBoundingClientRect().width,
      );
      expect(width).toBeLessThanOrEqual(320);
      // Clipped inside the row rather than laid out at full length.
      const clipped = await page
        .locator(".files-page-tree-name-head")
        .first()
        .evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(clipped).toBe(true);
    });

    /** Depth is what grows the bar, so the trail has to stop showing more of it. */
    test("a deep trail does not change the header height", async ({ page }) => {
      const ids = [
        "11111111-2222-4333-8444-555555555571",
        "11111111-2222-4333-8444-555555555572",
        "11111111-2222-4333-8444-555555555573",
        "11111111-2222-4333-8444-555555555574",
      ];
      const names = [
        "Client engagements and retainers",
        "Quarterly reconciliation attachments",
        "Supporting documentation bundle 2024",
        "Signed originals awaiting countersignature",
      ];
      await stubStorageApis(page);
      await seedFiles(
        page,
        [{ id: "d-1", name: "d-1.pdf", remoteStorageId: null }],
        ids.map((id, i) => ({
          id,
          name: names[i],
          parentFolderId: i === 0 ? undefined : ids[i - 1],
        })),
      );
      await gotoFilesPage(page, { view: "all" });

      const header = page.locator(".files-page-navigation");
      const atRoot = await header.evaluate(
        (el) => el.getBoundingClientRect().height,
      );

      const tree = page.getByRole("tree", { name: /Folders/i });
      for (let i = 0; i < names.length; i += 1) {
        await tree
          .getByRole("treeitem", {
            name: new RegExp(names[i].slice(0, 12), "i"),
          })
          .first()
          .click();
        await expect(page).toHaveURL(new RegExp(ids[i]), { timeout: 5_000 });
      }
      const deep = await header.evaluate(
        (el) => el.getBoundingClientRect().height,
      );
      expect(deep).toBe(atRoot);
      // Two crumbs, whatever the depth; the rest live behind the overflow menu.
      await expect(page.locator(".files-page-breadcrumb")).toHaveCount(2);
      await expect(
        page.locator(".files-page-breadcrumb-overflow"),
      ).toBeVisible();
    });

    /** Walking into a folder must not resize the bar the breadcrumb sits in - the
     *  grid below it would jump by however much the header grew. */
    test("entering a folder does not change the header height", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [{ id: "h-1", name: "h-1.pdf", remoteStorageId: null }],
        [{ id: CHROME_FOLDER, name: "Invoices" }],
      );
      await gotoFilesPage(page, { view: "all" });

      const header = page.locator(".files-page-navigation");
      const atRoot = await header.evaluate(
        (el) => el.getBoundingClientRect().height,
      );

      await page.getByRole("treeitem", { name: /Invoices/i }).click();
      await expect(page).toHaveURL(new RegExp(CHROME_FOLDER), {
        timeout: 5_000,
      });
      const inFolder = await header.evaluate(
        (el) => el.getBoundingClientRect().height,
      );

      expect(inFolder).toBe(atRoot);
    });
  });

  test.describe("List view", () => {
    test.use({ autoGoto: false, filesViewMode: null });

    test("a failed server update keeps the file available for retry", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "report", name: "report.pdf", remoteStorageId: 42 },
      ]);
      await page.route("**/api/v1/storage/files/42", (route) =>
        route.fulfill({ status: 500 }),
      );
      await page.goto("/files?view=all");
      const actions = page
        .locator(".files-page-list-row")
        .getByTestId("file-card-actions");
      await (await openMenuItem(page, actions, /Update on server/i)).click();
      const dialog = page.getByRole("dialog");
      const confirm = dialog.getByRole("button", { name: /Update on server/i });
      await confirm.click();
      await expect(dialog).toContainText("Upload failed");
      await expect(confirm).toBeEnabled();
    });

    const FOLDER = "11111111-2222-4333-8444-555555555595";

    /** The library opens as a list, and remembers the grid once it is chosen. */
    test("is where the library starts, and the choice sticks", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "l-1", name: "l-1.pdf", remoteStorageId: null },
      ]);
      await page.goto("/files?view=recent", { waitUntil: "domcontentloaded" });

      await expect(page.locator(".files-page-list-row").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.locator(".files-page-card")).toHaveCount(0);

      await page
        .locator('.files-page-view-toggle-icon[title="Grid view"]')
        .first()
        .click();
      await expect(page.locator(".files-page-card").first()).toBeVisible();

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(".files-page-card").first()).toBeVisible({
        timeout: 15_000,
      });
    });

    /** A processing folder tells the same story in either view. */
    test("a processing folder carries its counts in a row", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [{ id: "l-2", name: "l-2.pdf", remoteStorageId: null }],
        [{ id: FOLDER, name: "Scans" }],
      );
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });

      const row = page
        .locator(".files-page-list-row")
        .filter({ hasText: "Scans" });
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.getByRole("button", { name: /folder actions/i }).click();
      await expect(
        page.getByRole("menuitem", { name: /Process files in this folder/i }),
      ).toBeVisible();
    });
  });

  test.describe("Selection chrome", () => {
    test.use({ autoGoto: false, filesViewMode: null });

    /** Guards the bug that put selection actions in their own row: a toolbar
     *  that wraps on selection moves every row down, and the second click of a
     *  double-click lands on the wrong file. */
    test("selecting files does not move the listing", async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "s-1", name: "alpha.pdf", remoteStorageId: null },
        { id: "s-2", name: "beta.pdf", remoteStorageId: null },
        { id: "s-3", name: "gamma.pdf", remoteStorageId: null },
      ]);
      await page.goto("/files?view=recent", { waitUntil: "domcontentloaded" });

      const rows = page.locator(".files-page-list-row:not(.is-header)");
      await expect(rows.first()).toBeVisible({ timeout: 15_000 });
      const topOf = async () =>
        (await rows.first().boundingBox())?.y ?? Number.NaN;

      // boundingBox() can be null for a beat after the row is "visible" (WebKit
      // layout timing), so wait for a real y before capturing the baseline.
      await expect
        .poll(async () => Number.isFinite(await topOf()), { timeout: 15_000 })
        .toBe(true);
      const before = await topOf();
      await rows.nth(0).click();
      await rows.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await expect(page.locator(".files-page-toolbar-info")).toHaveText(
        /2 selected/i,
      );
      await expect.poll(topOf, { timeout: 15_000 }).toBeCloseTo(before, 0);
    });
  });

  test.describe("Library chrome placement", () => {
    test.use({ autoGoto: false });

    test("the path is on the library row and the actions are in the sidebar", async ({
      page,
    }) => {
      const NESTED = "11111111-2222-4333-8444-555555555581";
      const PARENT = "11111111-2222-4333-8444-555555555580";
      await stubStorageApis(page);
      await seedFiles(
        page,
        [{ id: "b-1", name: "b-1.pdf", remoteStorageId: null }],
        [
          { id: PARENT, name: "Engagements" },
          { id: NESTED, name: "Signed originals", parentFolderId: PARENT },
        ],
      );
      await gotoFilesPage(page, { view: "all" });

      const bar = page.locator(".workbench-bar");
      await expect(bar).toBeVisible({ timeout: 10_000 });
      const row = page.locator(".files-page-navigation");
      // On the library's row, and not in the bar above it.
      await expect(
        row.getByRole("navigation", { name: /Folder path/i }),
      ).toHaveCount(0);
      await expect(
        row.getByRole("button", { name: /New folder/i }),
      ).toHaveCount(0);
      await expect(
        page.locator('[data-testid="files-rail-new-folder"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="files-rail-refresh"]'),
      ).toBeVisible();
      await expect(
        bar.getByRole("navigation", { name: /Folder path/i }),
      ).toHaveCount(0);

      const tree = page.getByRole("tree", { name: /Folders/i });
      await tree.getByRole("treeitem", { name: /Engagements/i }).click();
      await expect(page).toHaveURL(new RegExp(PARENT), { timeout: 5_000 });
      await tree.getByRole("treeitem", { name: /Signed originals/i }).click();
      await expect(page).toHaveURL(new RegExp(NESTED), { timeout: 5_000 });

      // Two crumbs whatever the depth, and the bar stays one row tall.
      await expect(page.locator(".files-page-breadcrumb")).toHaveCount(2);
      await expect(bar).toHaveAttribute("data-wrapped", "false");
    });
  });

  test.describe("Document actions in the library", () => {
    test.use({ autoGoto: false });

    /** Save, Save As and Close act on an open document, and the library has none.
     *  Desktop is where this shows: two save glyphs sit side by side there. */
    test("saving and closing are absent from the library", async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "d-a", name: "d-a.pdf", remoteStorageId: null },
      ]);
      await gotoFilesPage(page);

      const bar = page.locator(".workbench-bar");
      await expect(bar).toBeVisible({ timeout: 10_000 });
      for (const name of [/^Save$/i, /Save As/i, /Close (All|PDF)/i]) {
        await expect(bar.getByRole("button", { name })).toHaveCount(0);
      }
    });
  });

  test.describe("Folder navigation", () => {
    const FOLDER_ID = "11111111-2222-4333-8444-555555555555";
    test.beforeEach(async ({ page }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [
          { id: "nav-outside", name: "nav-outside.pdf", remoteStorageId: null },
          {
            id: "nav-inside",
            name: "nav-inside.pdf",
            remoteStorageId: null,
            folderId: FOLDER_ID,
          },
        ],
        [{ id: FOLDER_ID, name: "Invoices" }],
      );
    });
    test.use({ autoGoto: false });

    const intoFolder = async (page: Page) => {
      const tree = page.getByRole("tree", { name: /Folders/i });
      await expect(tree).toBeVisible({ timeout: 10_000 });
      await tree.getByRole("treeitem", { name: /Invoices/i }).click();
      await expect(page).toHaveURL(new RegExp(`/files/${FOLDER_ID}`), {
        timeout: 5_000,
      });
    };

    /**
     * A breadcrumb is a plain jump to an ancestor. Everything the selection change
     * drives - the listing, the folder filters, the path write - has to survive it.
     */
    test("clicking the active library tab returns to the root without throwing", async ({
      page,
    }) => {
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      await intoFolder(page);

      const crumbs = page.getByRole("navigation", { name: /Folder path/i });
      await expect(crumbs).toBeVisible({ timeout: 5_000 });
      await expect(
        crumbs.getByRole("button", { name: /Stirling library/i }),
      ).toHaveCount(0);
      await page
        .getByRole("navigation", { name: "File sources" })
        .getByRole("button", { name: "Stirling library", exact: true })
        .click();

      await expect(page).toHaveURL(/\/files\?view=all$/, { timeout: 5_000 });
      await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
      // Still a working library, not a husk.
      await expect(page.getByRole("tree", { name: /Folders/i })).toBeVisible();
    });

    /**
     * Back walks up one level per press, and lands where it says it does. Anything
     * that writes the path in response to the selection can push the folder being
     * left back on top of the entry just landed on, which reads as a press that did
     * nothing.
     */
    test("back steps up one folder per press", async ({ page }) => {
      const NESTED = "11111111-2222-4333-8444-555555555556";
      await seedFiles(
        page,
        [
          {
            id: "nav-nested",
            name: "nav-nested.pdf",
            remoteStorageId: null,
            folderId: NESTED,
          },
        ],
        [
          { id: FOLDER_ID, name: "Invoices" },
          { id: NESTED, name: "Paid", parentFolderId: FOLDER_ID },
        ],
      );
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });

      const tree = page.getByRole("tree", { name: /Folders/i });
      await expect(tree).toBeVisible({ timeout: 10_000 });
      await tree.getByRole("treeitem", { name: /Invoices/i }).click();
      await expect(page).toHaveURL(new RegExp(FOLDER_ID), { timeout: 5_000 });
      await tree.getByRole("treeitem", { name: /Paid/i }).click();
      await expect(page).toHaveURL(new RegExp(NESTED), { timeout: 5_000 });

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(FOLDER_ID), { timeout: 5_000 });
      await page.goBack();
      await expect(page).toHaveURL(/\/files\?view=all$/, { timeout: 5_000 });
      await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
    });

    /** Each folder is its own history entry, so Back walks up the tree rather than
     *  out of the library, and Forward returns to the folder. */
    test("back leaves the folder rather than the library, and forward returns", async ({
      page,
    }) => {
      await page.goto("/files?view=all", { waitUntil: "domcontentloaded" });
      await intoFolder(page);
      const deep = page.url();

      await page.goBack();
      await expect(page).toHaveURL(/\/files\?view=all$/, { timeout: 5_000 });
      await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);

      await page.goForward();
      await expect(page).toHaveURL(deep, { timeout: 5_000 });
      await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
    });
  });

  test.describe("Long lists", () => {
    test.use({ autoGoto: false });

    /**
     * A folder can hold thousands of files, so the grid renders a window of them plus
     * a spacer at each end rather than the whole list. Needs a real browser: without
     * layout the window stands down and everything renders, which is the intended
     * fallback but proves nothing about the windowing.
     */
    test("renders a window of a long list, not all of it", async ({ page }) => {
      // Seeding 400 records and reading them back is the slowest spec in this
      // file: on webkit in CI the first card paints well past the default waits.
      test.setTimeout(120_000);
      const COUNT = 400;
      await stubStorageApis(page);
      await seedFiles(
        page,
        Array.from({ length: COUNT }, (_, i) => ({
          id: `bulk-${i}`,
          name: `bulk-${String(i).padStart(4, "0")}.pdf`,
          remoteStorageId: null,
        })),
      );
      await gotoFilesPage(page, { timeout: 30_000 });

      const cards = page.locator(
        ".files-page-card:not(.files-page-skeleton-card)",
      );
      // Windowing stands down until the scroller is measured, so the first paint
      // can carry every card; poll for the window it settles into.
      await expect
        .poll(async () => cards.count(), { timeout: 10_000 })
        .toBeLessThan(COUNT / 2);
      expect(await cards.count()).toBeGreaterThan(0);

      // The spacers stand in for the rest, so the scroll height still reflects the
      // whole folder rather than only what is mounted.
      const scroller = page.locator(".files-page-content");
      const metrics = await scroller.evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight * 3);

      // Scrolling to the end swaps the window rather than growing it.
      const firstBefore = await cards.first().textContent();
      await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expect
        .poll(async () => cards.first().textContent(), { timeout: 5_000 })
        .not.toBe(firstBefore);
      expect(await cards.count()).toBeLessThan(COUNT / 2);
    });
  });

  test.describe("Clear recents", () => {
    test.use({ autoGoto: false });

    test("clears everything outside folders, including open and unsaved files, and never touches the cloud", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [
          { id: "loose", name: "loose.pdf", remoteStorageId: null },
          { id: "cloudy", name: "cloudy.pdf", remoteStorageId: 7 },
          {
            id: "filed",
            name: "filed.pdf",
            remoteStorageId: null,
            folderId: "vf-1",
          },
          {
            id: "dirty",
            name: "dirty.pdf",
            remoteStorageId: null,
            localFilePath: "C:/docs/dirty.pdf",
            isDirty: true,
          },
          {
            id: "edited",
            name: "edited.pdf",
            remoteStorageId: 8,
            remoteStorageUpdatedAt: 1,
          },
        ],
        [{ id: "vf-1", name: "Kept" }],
      );
      const serverDeletes: string[] = [];
      page.on("request", (req) => {
        if (req.method() === "DELETE" && req.url().includes("/api/v1/storage"))
          serverDeletes.push(req.url());
      });

      await page.goto("/editor", { waitUntil: "domcontentloaded" });
      const rows = page.locator(".file-sidebar-file-item");
      await expect(rows).toHaveCount(5, { timeout: 10_000 });
      // An upload lands open in the workbench; the clear closes it too.
      await uploadFiles(
        page,
        `${import.meta.dirname}/../test-fixtures/sample.pdf`,
      );
      await expect(rows).toHaveCount(6);

      // The grouped sidebar shows it on the Recent header, revealed on hover.
      await page
        .locator(".file-sidebar-group-header-row", { hasText: "Recent" })
        .hover();
      await page.getByTestId("file-sidebar-clear-recents").click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("Clear 5 files from recents?");
      await expect(dialog).toContainText("This can't be undone.");
      await expect(dialog).toContainText("1 of them is open in the workbench.");
      await page.getByTestId("file-sidebar-clear-recents-confirm").click();

      await expect(rows).toHaveCount(1);
      await expect(rows.filter({ hasText: "filed.pdf" })).toHaveCount(1);
      // Only kept files are left, so there is nothing more to clear.
      await expect(page.getByTestId("file-sidebar-clear-recents")).toHaveCount(
        0,
      );
      expect(serverDeletes).toEqual([]);
    });

    test("files another tab filed or built on while the dialog is open are kept", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(
        page,
        [
          { id: "loose", name: "loose.pdf", remoteStorageId: null },
          { id: "moved", name: "moved.pdf", remoteStorageId: null },
          { id: "base", name: "base.pdf", remoteStorageId: null },
        ],
        [{ id: "vf-1", name: "Kept" }],
      );
      await page.goto("/editor", { waitUntil: "domcontentloaded" });
      const rows = page.locator(".file-sidebar-file-item");
      await expect(rows).toHaveCount(3, { timeout: 10_000 });

      await page
        .locator(".file-sidebar-group-header-row", { hasText: "Recent" })
        .hover();
      await page.getByTestId("file-sidebar-clear-recents").click();
      await expect(page.getByRole("dialog")).toContainText(
        "Clear 3 files from recents?",
      );
      // Written straight to storage, as another tab would: "moved" goes into a
      // folder, and "base" gets a newer version on top of it.
      await page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open("stirling-pdf-files");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction("files", "readwrite");
              const store = tx.objectStore("files");
              const moved = store.get("moved");
              moved.onsuccess = () =>
                store.put({ ...moved.result, folderId: "vf-1" });
              const base = store.get("base");
              base.onsuccess = () => {
                store.put({ ...base.result, isLeaf: false });
                store.put({
                  ...base.result,
                  id: "base-v2",
                  fileId: "base-v2",
                  quickKey: "base-v2",
                  parentFileId: "base",
                  versionNumber: 2,
                });
              };
              tx.oncomplete = () => {
                db.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
          }),
      );
      await page.getByTestId("file-sidebar-clear-recents-confirm").click();

      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(rows.filter({ hasText: "loose.pdf" })).toHaveCount(0);
      await expect(rows.filter({ hasText: "moved.pdf" })).toHaveCount(1);
      // The new version still has the old one under it as history.
      const history = await page.evaluate(
        () =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open("stirling-pdf-files");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const get = db
                .transaction("files")
                .objectStore("files")
                .get("base");
              get.onsuccess = () => {
                db.close();
                resolve(get.result != null);
              };
              get.onerror = () => reject(get.error);
            };
          }),
      );
      expect(history).toBe(true);
    });

    test("Skip open files clears the rest and leaves open files alone", async ({
      page,
    }) => {
      await stubStorageApis(page);
      await seedFiles(page, [
        { id: "loose", name: "loose.pdf", remoteStorageId: null },
      ]);
      await page.goto("/editor", { waitUntil: "domcontentloaded" });
      const rows = page.locator(".file-sidebar-file-item");
      await expect(rows).toHaveCount(1, { timeout: 10_000 });
      await uploadFiles(
        page,
        `${import.meta.dirname}/../test-fixtures/sample.pdf`,
      );
      await expect(rows).toHaveCount(2);

      await page
        .locator(".file-sidebar-group-header-row", { hasText: "Recent" })
        .hover();
      await page.getByTestId("file-sidebar-clear-recents").click();
      await expect(page.getByRole("dialog")).toContainText(
        "1 of them is open in the workbench.",
      );
      await page.getByTestId("file-sidebar-clear-recents-skip-open").click();

      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("sample.pdf");
    });
  });
});
