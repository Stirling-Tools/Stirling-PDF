import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";
import path from "path";

test.use({ autoGoto: false });

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);

const formField = (body: string, name: string) =>
  body.match(new RegExp(`name="${name}"\r\n\r\n([^\r]*)`))?.[1];

/**
 * Add Page Numbers walks the user through a multi-step config: position
 * (corner / centre), font/size, page range. Asserting the run button
 * starts disabled and enables only after a file is uploaded catches
 * the most common regression — a config-validation effect that fails
 * to mark the form valid.
 */
test.describe("Add Page Numbers tool — config validation", () => {
  test("run button stays disabled until a PDF is uploaded", async ({
    page,
  }) => {
    await page.goto("/add-page-numbers");
    await page.waitForLoadState("domcontentloaded");

    const runBtn = page.locator('[data-tour="run-button"]');
    await expect(runBtn).toBeVisible({ timeout: 5_000 });
    await expect(runBtn).toBeDisabled();

    await uploadFiles(page, SAMPLE_PDF);

    // After upload the run button should enable (default position selected)
    await expect(runBtn).toBeEnabled({ timeout: 5_000 });
  });

  test("preview draws the number where it will be stamped", async ({
    page,
  }) => {
    await page.goto("/add-page-numbers");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    const label = page.getByTestId("page-number-preview-label");
    await expect(label).toHaveText("1", { timeout: 5_000 });

    const preview = page.getByTestId("page-number-preview-page");
    await preview.getByRole("button", { name: "9", exact: true }).click();
    await page.mouse.move(0, 0);

    // Both boxes in one read, polled: the panel can still be scrolling or
    // resizing after the click. Medium margin is 3.5% of the page; the range
    // allows for font metrics.
    const placement = () =>
      label.evaluate((el) => {
        const pageBox = el
          .closest('[data-testid="page-number-preview-page"]')!
          .getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const right = (pageBox.right - box.right) / pageBox.width;
        const bottom = (pageBox.bottom - box.bottom) / pageBox.height;
        const ok =
          right > 0.02 && right < 0.05 && bottom > 0.01 && bottom < 0.05;
        return ok ? "bottom-right margin" : `right ${right}, bottom ${bottom}`;
      });
    await expect.poll(placement).toBe("bottom-right margin");
  });

  test("Bates numbers carry on across the selected files", async ({ page }) => {
    // Pages per fixture, so each file's start can be checked against the files
    // before it in the order the run sends them.
    const pages: Record<string, number> = {
      "multi-page-sample.pdf": 3,
      "sample.pdf": 1,
      "rotated-pages.pdf": 4,
    };
    const fixture = (name: string) =>
      path.join(import.meta.dirname, "../test-fixtures", name);
    const requests: string[] = [];
    await page.route("**/api/v1/misc/add-page-numbers", (route) => {
      requests.push(route.request().postDataBuffer()?.toString("latin1") ?? "");
      return route.fulfill({
        status: 200,
        contentType: "application/pdf",
        path: SAMPLE_PDF,
      });
    });
    await page.goto("/add-page-numbers");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, Object.keys(pages).map(fixture));

    await page.getByText("Bates", { exact: true }).click();
    await page.getByRole("textbox", { name: "Prefix" }).fill("ABC");
    await expect(page.getByTestId("page-number-preview-label")).toHaveText(
      "ABC000001",
    );

    await page.locator('[data-tour="run-button"]').click();
    await expect.poll(() => requests.length).toBe(3);

    const sent = requests.map((body) => ({
      file: body.match(/filename="([^"]+)"/)?.[1] ?? "",
      start: Number(formField(body, "startingNumber")),
    }));
    expect(sent.map((r) => r.file).sort()).toEqual(Object.keys(pages).sort());
    // One running sequence: each file starts one past the previous file's last page.
    let next = 1;
    for (const { file, start } of sent) {
      expect(start, file).toBe(next);
      next += pages[file];
    }
    for (const body of requests) {
      expect(formField(body, "pagesToNumber")).toBe("");
      expect(formField(body, "customText")).toBe("ABC{n}");
      expect(formField(body, "zeroPad")).toBe("6");
      expect(formField(body, "position")).toBe("8");
    }
  });

  test("a failed file stops a Bates run without changing any file", async ({
    page,
  }) => {
    const names = ["multi-page-sample.pdf", "sample.pdf", "rotated-pages.pdf"];
    let requests = 0;
    await page.route("**/api/v1/misc/add-page-numbers", (route) => {
      requests += 1;
      return requests === 2
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Stamping failed" }),
          })
        : route.fulfill({
            status: 200,
            contentType: "application/pdf",
            path: SAMPLE_PDF,
          });
    });
    await page.goto("/add-page-numbers");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(
      page,
      names.map((name) =>
        path.join(import.meta.dirname, "../test-fixtures", name),
      ),
    );

    await page.getByText("Bates", { exact: true }).click();
    await page.locator('[data-tour="run-button"]').click();

    await expect(
      page.getByText(
        /No files were changed because .+ could not be processed\. \(Stamping failed\)/,
      ),
    ).toBeVisible();
    expect(requests).toBe(2);
  });
});
