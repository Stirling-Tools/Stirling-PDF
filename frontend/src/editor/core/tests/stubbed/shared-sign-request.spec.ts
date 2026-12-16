import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { Page, Route } from "@playwright/test";
import path from "path";

const SAMPLE_PDF = path.join(
  import.meta.dirname,
  "../test-fixtures/sample.pdf",
);
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const REQUEST = {
  sessionId: "req-1",
  documentName: "agreement.pdf",
  ownerUsername: "alice",
  createdAt: "2026-12-01T09:00:00Z",
  dueDate: "",
  myStatus: "PENDING",
  finalized: false,
};

async function mockSigning(page: Page) {
  await page.route("**/api/v1/config/app-config", (route: Route) =>
    route.fulfill({
      json: { enableLogin: false, storageGroupSigningEnabled: true },
    }),
  );
  await page.route("**/api/v1/proprietary/signatures**", (route: Route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await page.route("**/api/v1/security/cert-sign/sessions", (route: Route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(
    "**/api/v1/security/cert-sign/sign-requests",
    (route: Route) => route.fulfill({ json: [REQUEST] }),
  );
  await page.route(
    "**/api/v1/security/cert-sign/sign-requests/req-1",
    (route: Route) =>
      route.fulfill({
        json: { ...REQUEST, message: "Please sign", canSign: true },
      }),
  );
  await page.route(
    "**/api/v1/security/cert-sign/sign-requests/req-1/document",
    (route: Route) =>
      route.fulfill({ contentType: "application/pdf", path: SAMPLE_PDF }),
  );
  await page.addInitScript((png) => {
    localStorage.setItem(
      "stirling:saved-signatures:v1",
      JSON.stringify([
        {
          id: "sig-1",
          type: "image",
          label: "Jordan",
          scope: "localStorage",
          dataUrl: png,
          createdAt: 1,
          updatedAt: 1,
        },
      ]),
    );
    localStorage.setItem("stirling:sign:default-signature-id", "sig-1");
  }, PNG);
}

test.describe("Signing a request in the signing view", () => {
  test("places signatures with Sign's picker on a document that stays read-only", async ({
    page,
  }) => {
    await mockSigning(page);
    await page.goto("/shared-sign");
    await page.getByText("agreement.pdf").first().click();

    const picker = page.getByTestId("signature-picker");
    await expect(picker).toContainText("Jordan", { timeout: 20_000 });
    await expect(page.getByTestId("placement-status")).toContainText("Jordan");

    const pdfPage = page.locator("[data-page-index]").first();
    await expect(pdfPage).toBeVisible({ timeout: 20_000 });
    const box = await pdfPage.boundingBox();
    if (!box) throw new Error("PDF page has no bounding box");
    // The page can be taller than the window, so click near its visible top.
    const x = box.x + box.width * 0.4;
    await page.mouse.move(x, box.y + 280);
    await page.mouse.click(x, box.y + 300);
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );

    await page
      .getByTestId("placed-signatures")
      .getByRole("button", { name: "Remove Jordan" })
      .click();
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (0)",
    );
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );

    await expect(
      page.getByRole("button", { name: "Edit Text", exact: true }),
    ).toHaveCount(0);

    await page.getByTestId("complete-and-sign").click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});
