import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { openInTextEditor } from "@editor/tests/helpers/pdf-text-editor";
import type { Page } from "@playwright/test";
import path from "path";

test.use({ autoGoto: false });

// Changes made across the whole document from the side panel.
const SAMPLE = path.join(
  import.meta.dirname,
  "../../../../../public/samples/Sample.pdf",
);

interface RunView {
  id: string;
  locked: boolean;
}

type StoreWindow = {
  __editor_store: {
    doc: {
      page: (i: number) => {
        runs: {
          id: string;
          locked: boolean;
        }[];
      };
    };
    selection: {
      selectOne: (id: string) => void;
      selectMany: (
        runIds: string[],
        additive: boolean,
        imageIds: string[],
      ) => void;
      value: { runIds: string[] };
    };
  };
};

function runs(page: Page): Promise<RunView[]> {
  return page.evaluate(() =>
    (window as unknown as StoreWindow).__editor_store.doc
      .page(0)
      .runs.map((r) => ({
        id: r.id,
        locked: r.locked,
      })),
  );
}

async function open(page: Page): Promise<void> {
  await openInTextEditor(page, SAMPLE);
  await expect(page.getByTestId("pdf-editor-page-0")).toBeVisible({
    timeout: 30_000,
  });
}

test.describe("PDF text editor - document-wide changes", () => {
  test("Unlock all frees locked text", async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    const target = (await runs(page))[0];

    await page.evaluate(
      (id) =>
        (window as unknown as StoreWindow).__editor_store.selection.selectOne(
          id,
        ),
      target.id,
    );
    await page.getByTestId("pdf-editor-toggle-lock").first().click();
    await page.evaluate(() =>
      (window as unknown as StoreWindow).__editor_store.selection.selectMany(
        [],
        false,
        [],
      ),
    );
    await expect(page.getByTestId("pdf-editor-document-locked")).toBeVisible();

    await page.getByTestId("pdf-editor-unlock-all").click();
    await expect(page.getByTestId("pdf-editor-document-locked")).toHaveCount(0);
    expect((await runs(page)).find((r) => r.id === target.id)!.locked).toBe(
      false,
    );
  });
});
