import { test, expect, type Page } from "@playwright/test";
import path from "path";

// Rotated with a crop box: the page fractions the server draws in must follow what is shown.
const DOCUMENT = path.join(
  import.meta.dirname,
  "../test-fixtures/cropbox-rotate90.pdf",
);

const PARTICIPANT = {
  id: 1,
  email: "guest@example.test",
  name: "Guest",
  status: "PENDING",
  shareToken: "guest-token",
  expiresAt: null,
  hasCompleted: false,
  isExpired: false,
};

async function mockGuestApis(page: Page) {
  await page.route("**/api/v1/workflow/participant/session**", (route) =>
    route.fulfill({
      json: {
        sessionId: "s1",
        documentName: "agreement.pdf",
        status: "IN_PROGRESS",
        ownerUsername: "owner",
        message: "Please sign",
        dueDate: null,
        participants: [],
      },
    }),
  );
  await page.route("**/api/v1/workflow/participant/details**", (route) =>
    route.fulfill({ json: PARTICIPANT }),
  );
  await page.route("**/api/v1/workflow/participant/document**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      path: DOCUMENT,
    }),
  );
}

test.describe("Guest signing by link", () => {
  test("places a typed signature and submits it with the page fractions shown", async ({
    page,
  }) => {
    await mockGuestApis(page);
    let submitted: string | null = null;
    await page.route(
      "**/api/v1/workflow/participant/submit-signature",
      (route) => {
        submitted =
          route.request().postDataBuffer()?.toString("latin1") ?? null;
        return route.fulfill({
          json: { ...PARTICIPANT, status: "SIGNED", hasCompleted: true },
        });
      },
    );

    await page.goto("/workflow/sign/guest-token");
    const firstPage = page.getByTestId("guest-page-1");
    await expect(firstPage).toBeVisible({ timeout: 15000 });

    // Placing needs a signature first, so submitting now asks for one.
    await page.getByTestId("submit-signature-button").click();
    await expect(
      page.getByText("Place your signature on the document first."),
    ).toBeVisible();

    await page.getByTestId("guest-create-signature").click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('label[for$="-type"]').click();
    await dialog.getByPlaceholder("Type your name").fill("Jane Guest");
    await dialog.getByRole("button", { name: "Use signature" }).click();
    await expect(page.getByTestId("guest-signature-card")).toBeVisible();

    const box = await firstPage.boundingBox();
    if (!box) throw new Error("page not laid out");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId("guest-mark")).toHaveCount(1);

    await page.getByTestId("submit-signature-button").click();
    await expect(
      page.getByText("Signature submitted successfully!"),
    ).toBeVisible();

    const marks = JSON.parse(
      /name="wetSignaturesData"\r\n\r\n([^\r]*)/.exec(submitted ?? "")?.[1] ??
        "[]",
    ) as {
      type: string;
      data: string;
      page: number;
      x: number;
      y: number;
      width: number;
    }[];
    expect(marks).toHaveLength(1);
    expect(marks[0].type).toBe("image");
    expect(marks[0].data).toMatch(/^data:image\//);
    expect(marks[0].page).toBe(0);
    // Centred on the click, in fractions of the page as displayed.
    expect(marks[0].x + marks[0].width / 2).toBeCloseTo(0.5, 1);
    expect(/name="certType"\r\n\r\nSERVER/.test(submitted ?? "")).toBe(true);
  });

  test("tells the guest why the server refused to sign for them", async ({
    page,
  }) => {
    await mockGuestApis(page);
    await page.route(
      "**/api/v1/workflow/participant/submit-signature",
      (route) =>
        route.fulfill({
          status: 400,
          contentType: "application/problem+json",
          body: JSON.stringify({
            status: 400,
            detail:
              "This server can't sign for you. Choose your own certificate file instead.",
          }),
        }),
    );

    await page.goto("/workflow/sign/guest-token");
    const firstPage = page.getByTestId("guest-page-1");
    await expect(firstPage).toBeVisible({ timeout: 15000 });
    await page.getByTestId("guest-create-signature").click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('label[for$="-type"]').click();
    await dialog.getByPlaceholder("Type your name").fill("Jane Guest");
    await dialog.getByRole("button", { name: "Use signature" }).click();
    await firstPage.click();
    await page.getByTestId("submit-signature-button").click();

    await expect(
      page.getByText(/Choose your own certificate file instead/),
    ).toBeVisible();
  });
});
