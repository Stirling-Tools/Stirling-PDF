import fs from "fs";
import path from "path";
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
