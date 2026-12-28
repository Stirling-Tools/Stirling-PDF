import fs from "fs";
import path from "path";
import JSZip from "jszip";
import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";

const FIXTURES = path.join(import.meta.dirname, "../test-fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name));

async function open(page: Page, name: string, buffer: Buffer = fixture(name)) {
  await page.getByTestId("files-button").click();
  await page
    .getByTestId("file-input")
    .setInputFiles({ name, mimeType: "", buffer });
}

test("a CSV sorts by a column and finds text", async ({ page }) => {
  await open(
    page,
    "stock.csv",
    Buffer.from("Item;Qty\nBolt;10\nNut;9\nWasher;100\n"),
  );
  const cells = page.getByRole("gridcell");
  await expect(cells.first()).toHaveText("Bolt");

  await page.getByRole("button", { name: "Qty" }).click();
  await expect(cells.first()).toHaveText("Nut");

  await page
    .getByRole("search")
    .getByLabel("Find", { exact: true })
    .fill("washer");
  await expect(page.getByText("1 of 1")).toBeVisible();
});

test("code lines start at the same column whatever their number", async ({
  page,
}) => {
  const text = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\n");
  await open(page, "lines.txt", Buffer.from(text));
  const left = async (line: string) =>
    (await page.getByText(line, { exact: true }).boundingBox())?.x;
  await expect(page.getByText("row 11", { exact: true })).toBeVisible();
  expect(await left("row 11")).toBe(await left("row 0"));
});

for (const name of ["sample.tiff", "sample.svg", "sample.webp", "sample.cbz"]) {
  test(`${name} shows as an image that zooms`, async ({ page }) => {
    await open(page, name);
    await expect(page.locator(".nonpdf-stage__frame").first()).toBeVisible();
    const zoom = page.getByTestId("viewer-zoom-input");
    const fitted = parseInt(await zoom.inputValue(), 10);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect
      .poll(async () => parseInt(await zoom.inputValue(), 10))
      .toBeGreaterThan(fitted);
    await zoom.fill("50");
    await zoom.press("Enter");
    await expect(zoom).toHaveValue("50%");
    await page.getByRole("button", { name: "Rotate Left" }).click();
    await expect(page.locator(".nonpdf-stage__image").first()).toHaveAttribute(
      "style",
      /rotate\(270deg\)/,
    );
  });
}

for (const name of ["sample.tiff", "sample.cbz"]) {
  test(`${name} shows a thumbnail on hover`, async ({ page }) => {
    await open(page, name);
    await page.locator(".file-sidebar-file-item").hover();
    const thumbnail = page.locator(".file-sidebar-thumb-img");
    await expect(thumbnail).toHaveAttribute("src", /^data:image\/jpeg/);
    await expect(thumbnail).toHaveJSProperty("complete", true);
    await expect(thumbnail).not.toHaveJSProperty("naturalWidth", 0);
  });
}

test("a comic scrolls through its pages, decoding only those nearby", async ({
  page,
}) => {
  const zip = new JSZip();
  for (let i = 1; i <= 20; i++) {
    zip.file(`page${i}.png`, fixture("sample.png"));
  }
  await open(page, "long.cbz", await zip.generateAsync({ type: "nodebuffer" }));
  const scroller = page.getByTestId("page-scroller");
  const shown = (number: number) =>
    scroller.getByRole("img", { name: `long.cbz, ${number} of 20` });
  const pageNumber = page.getByLabel("Page number");
  await expect(shown(1)).toBeInViewport();
  await expect(pageNumber).toHaveValue("1");
  await expect(shown(20)).toHaveCount(0);

  await scroller.hover();
  await page.mouse.wheel(0, 1500);
  await expect(pageNumber).not.toHaveValue("1");
  await expect(shown(6)).toBeInViewport();

  await page.getByRole("button", { name: "Next Page" }).click();
  await scroller.press("End");
  await expect(pageNumber).toHaveValue("20");
  await expect(shown(20)).toBeInViewport();
  await expect(shown(1)).toHaveCount(0);

  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(shown(20)).toBeInViewport();

  await pageNumber.fill("8");
  await pageNumber.press("Enter");
  await expect(shown(8)).toBeInViewport();
});

for (const name of ["clip.mp4", "schema.xsd", "style.xsl", "view.jsx"]) {
  test(`${name} offers no preview, as no tool uses the format`, async ({
    page,
  }) => {
    await open(page, name, Buffer.from("<a/>"));
    await expect(
      page.getByText("Preview not available for this file type"),
    ).toBeVisible();
  });
}

for (const [name, text] of [
  ["extracted.js", "app.alert(1)"],
  ["chunks.jsonl", '{"chunk":1}'],
]) {
  test(`${name}, which a tool produces, can be read`, async ({ page }) => {
    await open(page, name, Buffer.from(text));
    await expect(page.locator(".nonpdf-view").first()).toContainText(
      name === "extracted.js" ? text : "chunk",
    );
  });
}

for (const [name, endpoint] of [
  ["stock.csv", "file/pdf"],
  ["data.xml", "file/pdf"],
  ["notes.markdown", "markdown/pdf"],
  ["scan.tif", "img/pdf"],
]) {
  test(`${name} converts from the viewer's button`, async ({ page }) => {
    const requests: string[] = [];
    await page.route("**/api/v1/convert/**", (route) => {
      requests.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        contentType: "application/pdf",
        body: fixture("sample.pdf"),
      });
    });
    await open(
      page,
      name,
      name === "scan.tif" ? fixture("sample.tiff") : Buffer.from("<a>1</a>"),
    );
    await page.getByRole("button", { name: "Convert to PDF" }).click();
    await page.getByTestId("convert-to-dropdown").click();
    await expect(page.getByTestId("format-option-pdf")).toBeEnabled();
    await page.getByTestId("format-option-pdf").click();
    await page.getByTestId("convert-button").click();
    await expect(page.getByTestId("download-result-button")).toBeVisible();
    expect(requests).toEqual([`/api/v1/convert/${endpoint}`]);
  });
}

test("a file Convert cannot read has no convert button", async ({ page }) => {
  await open(page, "chunks.jsonl", Buffer.from('{"chunk":1}'));
  await expect(page.locator(".nonpdf-view").first()).toContainText("chunk");
  await expect(
    page.getByRole("button", { name: "Convert to PDF" }),
  ).toHaveCount(0);
});
