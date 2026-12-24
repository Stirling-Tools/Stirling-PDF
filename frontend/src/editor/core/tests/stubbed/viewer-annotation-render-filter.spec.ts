import path from "node:path";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { choosePageView } from "@editor/tests/helpers/ui-helpers";

test.use({ autoGoto: "/annotate" });

test("text annotations follow page colors through editing and reopening", async ({
  page,
}, testInfo) => {
  const input = page
    .locator('[data-testid="file-input"], [data-testid="landing-file-input"]')
    .first();
  await input.setInputFiles(
    path.join(import.meta.dirname, "../test-fixtures/paragraph-sample.pdf"),
  );
  const pdf = page.locator('[data-page-index="0"]').first();
  await expect(pdf.locator(".pdf-selection-layer")).toBeAttached();
  await choosePageView(page, "Dark");
  await page.getByRole("button", { name: "Text box" }).click();
  const box = await pdf.boundingBox();
  if (!box) throw new Error("Missing PDF page");
  const { x, y, width, height } = box;
  await page.mouse.move(x + width * 0.1, y + height * 0.6);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.7, y + height * 0.8, { steps: 10 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await page.getByRole("button", { name: "#000000" }).click();
  await page.mouse.dblclick(x + width * 0.2, y + height * 0.65);
  await pdf.locator('[contenteditable="true"]').fill("Review this paragraph");

  const visual = pdf.locator("div:has(> div > span[contenteditable])");
  const dark = "invert(1) hue-rotate(180deg)";
  await expect(visual).toHaveCSS("filter", dark);
  await choosePageView(page, "Normal");
  await expect(visual).toHaveCSS("filter", "none");
  await choosePageView(page, "Sepia");
  await expect(visual).toHaveCSS("filter", "sepia(0.7) brightness(0.85)");
  await choosePageView(page, "Dark");
  await expect(visual).toHaveCSS("filter", dark);

  const save = page.getByRole("button", { name: "Save Changes" });
  await save.click();
  await expect(save).toBeDisabled();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const saved = testInfo.outputPath("annotated.pdf");
  await (await downloading).saveAs(saved);
  await page.getByRole("button", { name: "Close PDF" }).click();
  await expect(visual).toHaveCount(0);
  await input.setInputFiles(saved);
  await expect(visual.locator("img")).toBeVisible();
  await expect(visual.getByText("Review this paragraph")).toHaveCSS(
    "color",
    "rgb(0, 0, 0)",
  );
  await choosePageView(page, "Dark");
  await expect(visual).toHaveCSS("filter", dark);
  await choosePageView(page, "Normal");
  await expect(visual).toHaveCSS("filter", "none");
});
