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

/** Serves one request the user can sign, with a saved typed signature as their default. */
async function mockSigning(page: Page) {
  const state = {
    submitted: null as string | null,
    detailFetches: 0,
    documentFetches: 0,
  };
  await page.route("**/api/v1/config/app-config", (route: Route) =>
    route.fulfill({
      json: {
        enableLogin: false,
        storageGroupSigningEnabled: true,
        serverCertificateEnabled: true,
      },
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
    (route: Route) => {
      state.detailFetches += 1;
      return route.fulfill({
        json: state.submitted
          ? { ...REQUEST, message: "Please sign", myStatus: "SIGNED" }
          : { ...REQUEST, message: "Please sign", canSign: true },
      });
    },
  );
  await page.route(
    "**/api/v1/security/cert-sign/sign-requests/req-1/document",
    (route: Route) => {
      state.documentFetches += 1;
      return route.fulfill({
        contentType: "application/pdf",
        path: SAMPLE_PDF,
      });
    },
  );
  await page.route(
    "**/api/v1/security/cert-sign/sign-requests/req-1/sign",
    (route: Route) => {
      state.submitted =
        route.request().postDataBuffer()?.toString("latin1") ?? "";
      return route.fulfill({ json: {} });
    },
  );
  await page.addInitScript((png) => {
    localStorage.setItem(
      "stirling:saved-signatures:v1",
      JSON.stringify([
        {
          id: "sig-1",
          type: "text",
          label: "Jordan",
          scope: "localStorage",
          dataUrl: png,
          signerName: "Jordan Ellis",
          fontFamily: "Helvetica",
          fontSize: 24,
          textColor: "#000000",
          createdAt: 1,
          updatedAt: 1,
        },
      ]),
    );
    localStorage.setItem("stirling:sign:default-signature-id", "sig-1");
  }, PNG);
  return state;
}

async function openRequest(page: Page) {
  await page.goto("/shared-sign");
  await page.getByText("agreement.pdf").first().click();
  await expect(page.getByTestId("placement-status")).toContainText("Jordan", {
    timeout: 20_000,
  });
  const pdfPage = page.locator("[data-page-index]").first();
  await expect(pdfPage).toBeVisible({ timeout: 20_000 });
  const box = await pdfPage.boundingBox();
  if (!box) throw new Error("PDF page has no bounding box");
  return box;
}

// The page can be taller than the window, so place near its visible top.
async function placeAt(
  page: Page,
  box: { x: number; y: number; width: number },
  fx: number,
  dy: number,
) {
  const x = box.x + box.width * fx;
  await page.mouse.move(x, box.y + dy - 20);
  await page.mouse.click(x, box.y + dy);
}

test.describe("Signing a request in the signing view", () => {
  test("places signatures with Sign's picker on a document that stays read-only", async ({
    page,
  }) => {
    await mockSigning(page);
    const box = await openRequest(page);

    await placeAt(page, box, 0.4, 300);
    const placed = page.getByTestId("placed-signatures");
    await expect(placed).toContainText("On this document (1)");

    await placed.getByRole("button", { name: "Remove Jordan" }).click();
    await expect(placed).toContainText("On this document (0)");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(placed).toContainText("On this document (1)");

    await expect(
      page.getByRole("button", { name: "Edit Text", exact: true }),
    ).toHaveCount(0);

    // Closing leaves signing for home, after a warning.
    await page.getByRole("button", { name: "Leave signing" }).click();
    const leave = page.getByRole("dialog", { name: "Leave signing session?" });
    await leave.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("placed-signatures")).toBeVisible();
    await page.getByRole("button", { name: "Leave signing" }).click();
    await leave.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(page.getByTestId("placed-signatures")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Signing sessions" }),
    ).toHaveCount(0);
  });

  test("submits the placed marks with the certificate and then shows the request as signed", async ({
    page,
  }) => {
    const state = await mockSigning(page);
    const box = await openRequest(page);
    await placeAt(page, box, 0.4, 300);
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );

    // Typing in the certificate fields leaves a selected mark alone.
    await page.getByTestId("placed-signatures").getByText("Jordan").click();
    await page
      .getByRole("group", { name: "Signing steps" })
      .getByRole("button", { name: "Digital certificate" })
      .click();
    await expect(page.getByTestId("placed-signatures")).toBeHidden();
    await expect(page.getByRole("radio", { name: "Server" })).toBeChecked();
    await page.getByText("More options").click();
    const reason = page.getByRole("textbox", { name: /Reason/ });
    await reason.fill("Approved");
    await reason.press("Backspace");
    await reason.press("Control+z");
    await page
      .getByRole("group", { name: "Signing steps" })
      .getByRole("button", { name: "Sign", exact: true })
      .click();
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );
    await page.getByTestId("complete-and-sign").click();

    await expect(page.getByText("Your signature is submitted")).toBeVisible();
    await expect(page.getByTestId("complete-and-sign")).toHaveCount(0);
    expect(/name="certType"\r\n\r\nSERVER/.test(state.submitted ?? "")).toBe(
      true,
    );
    const marks = JSON.parse(
      /name="wetSignaturesData"\r\n\r\n([^\r]*)/.exec(
        state.submitted ?? "",
      )?.[1] ?? "[]",
    ) as {
      type: string;
      data: string;
      page: number;
      x: number;
      width: number;
    }[];
    expect(marks).toHaveLength(1);
    // Typed signatures are placed as their rendered image, as in Sign.
    expect(marks[0].type).toBe("image");
    expect(marks[0].data).toMatch(/^data:image\//);
    expect(marks[0].page).toBe(0);
    expect(marks[0].x + marks[0].width / 2).toBeCloseTo(0.4, 1);
  });

  test("keeps placed marks and the signature in hand through the periodic refresh", async ({
    page,
  }) => {
    await page.clock.install();
    const state = await mockSigning(page);
    const box = await openRequest(page);
    await placeAt(page, box, 0.4, 300);
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );
    await page
      .getByRole("group", { name: "Signing steps" })
      .getByRole("button", { name: "Digital certificate" })
      .click();
    await page.getByText("Upload", { exact: true }).click();
    const upload = page.getByRole("radio", { name: "Upload" });
    await expect(upload).toBeChecked();
    const detailsBefore = state.detailFetches;
    const documentsBefore = state.documentFetches;

    await page.clock.runFor(31_000);
    await page.waitForTimeout(1500);

    // The details are read again; the document is not, so the preview stays as it is.
    expect(state.detailFetches).toBeGreaterThan(detailsBefore);
    expect(state.documentFetches).toBe(documentsBefore);
    await expect(page.getByTestId("placed-signatures")).toContainText(
      "On this document (1)",
    );
    await expect(page.getByTestId("placement-status")).toContainText("Jordan");
    await expect(upload).toBeChecked();
  });

  test("closing asks first, then returns to the screen signing was opened from", async ({
    page,
  }) => {
    await mockSigning(page);
    await page.goto("/files");
    await expect(page).toHaveURL(/\/files/);
    await page
      .getByRole("button", { name: "Sign", exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog", { name: "Sign" })
      .getByText("agreement.pdf")
      .first()
      .click();
    await expect(page.getByTestId("placement-status")).toContainText("Jordan", {
      timeout: 20_000,
    });

    await page.getByRole("button", { name: "Leave signing" }).click();
    const leave = page.getByRole("dialog", { name: "Leave signing session?" });
    await leave.getByRole("button", { name: "Cancel" }).click();
    await expect(leave).toHaveCount(0);
    await expect(page.getByTestId("placement-status")).toBeVisible();

    await page.getByRole("button", { name: "Leave signing" }).click();
    await leave.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(page).toHaveURL(/\/files/);
    await expect(page.getByTestId("placement-status")).toHaveCount(0);
  });

  test("leaving by another route does not reuse the remembered screen", async ({
    page,
  }) => {
    await mockSigning(page);
    await page.goto("/files");
    await page
      .getByRole("button", { name: "Sign", exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog", { name: "Sign" })
      .getByText("agreement.pdf")
      .first()
      .click();
    await expect(page.getByTestId("placement-status")).toBeVisible({
      timeout: 20_000,
    });
    await page
      .getByRole("button", { name: "Editor", exact: true })
      .first()
      .click();
    await expect(page).not.toHaveURL(/\/files|\/shared-sign/);
    await expect(page.getByTestId("placement-status")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Signing sessions" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Add Files" }).first(),
    ).toBeVisible();
  });

  test("a signature placed in a sender's box fills it", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "stirling:sign:requirements-mock",
        JSON.stringify({
          "agreement.pdf": {
            level: "drawn",
            boxes: [
              {
                id: "b1",
                kind: "signature",
                pageIndex: 0,
                x: 0.55,
                y: 0.2,
                width: 0.3,
                height: 0.07,
              },
            ],
          },
        }),
      );
    });
    await mockSigning(page);
    const box = await openRequest(page);
    const boxes = page.getByRole("region", { name: /Your boxes/ });
    await expect(boxes).toContainText("0 of 1");
    await expect(page.getByTestId("complete-and-sign")).toBeDisabled();

    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.235);
    await expect(boxes).toContainText("1 of 1");
    await expect(page.getByTestId("complete-and-sign")).toBeEnabled();
  });
});
