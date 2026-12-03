import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { uploadFiles } from "@editor/tests/helpers/ui-helpers";
import type { Page, Route } from "@playwright/test";
import path from "path";

const FIXTURES_DIR = path.join(import.meta.dirname, "../test-fixtures");
const SAMPLE_PDF = path.join(FIXTURES_DIR, "sample.pdf");

// app-config the desktop bundle would return: hardware signing is offered only there.
const DESKTOP_APP_CONFIG = {
  enableLogin: false,
  isAdmin: false,
  languages: ["en-GB"],
  defaultLocale: "en-GB",
  hardwareSigningAvailable: true,
};

async function mockHardwareEndpoints(page: Page) {
  await page.route(
    "**/api/v1/security/cert-sign/hardware/capabilities",
    (route: Route) =>
      route.fulfill({
        json: {
          desktop: true,
          osName: "Windows 11",
          windowsStoreSupported: true,
          pkcs11Supported: true,
          detectedLibraries: [
            {
              name: "OpenSC",
              path: "C:/Program Files/OpenSC Project/OpenSC/pkcs11/opensc-pkcs11.dll",
            },
          ],
        },
      }),
  );
  await page.route(
    "**/api/v1/security/cert-sign/hardware/windows-certificates",
    (route: Route) =>
      route.fulfill({
        json: [
          {
            alias: "Anthony Stirling",
            source: "WINDOWS_STORE",
            subject: "CN=Anthony Stirling",
            displaySubject: "CN=Anthony Stirling",
            issuer: "CN=Anthony Stirling",
            subjectCommonName: "Anthony Stirling",
            issuerCommonName: "Anthony Stirling",
            serialNumber: "abc123",
            keyAlgorithm: "RSA",
            notBefore: "2026-01-01T00:00:00Z",
            notAfter: "2028-01-01T00:00:00Z",
            expired: false,
            notYetValid: false,
          },
        ],
      }),
  );
}

test.describe("CertSign tool - certificate source model", () => {
  test("skips the redundant source step and goes straight to certificate format when Upload is the only source", async ({
    page,
  }) => {
    await page.route("**/api/v1/security/cert-sign", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: { "Content-Disposition": 'attachment; filename="signed.pdf"' },
        body: Buffer.from("%PDF-1.4 stub\n"),
      }),
    );

    await page.goto("/cert-sign");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    await expect(page).toHaveURL(/\/cert-sign/);
    // With no server cert or hardware token there is nothing to choose, so the
    // whole "Certificate source" step is hidden and the format picker shows directly.
    await expect(page.getByText(/^pkcs12$/i).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/certificate source/i)).toHaveCount(0);
    await expect(
      page.getByText(/no other certificate sources are available/i),
    ).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /this device/i })).toHaveCount(
      0,
    );
    await expect(page.getByRole("radio", { name: /^server$/i })).toHaveCount(0);
  });

  test("does NOT offer 'This device' when not running as desktop", async ({
    page,
  }) => {
    await page.goto("/cert-sign");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    // No alternative sources: the source step is hidden, and hardware is never offered.
    await expect(page.getByText(/^pkcs12$/i).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("radio", { name: /this device/i })).toHaveCount(
      0,
    );
  });
});

test.describe("CertSign tool - hardware on mac/Linux (no Windows store)", () => {
  test.use({ autoGoto: false });

  test("'This device' goes straight to the USB-token path, no Windows-store toggle", async ({
    page,
  }) => {
    await page.route("**/api/v1/config/app-config", (route: Route) =>
      route.fulfill({ json: DESKTOP_APP_CONFIG }),
    );
    await page.route(
      "**/api/v1/security/cert-sign/hardware/capabilities",
      (route: Route) =>
        route.fulfill({
          json: {
            desktop: true,
            osName: "macOS 14",
            windowsStoreSupported: false,
            pkcs11Supported: true,
            detectedLibraries: [
              {
                name: "OpenSC",
                path: "/Library/OpenSC/lib/opensc-pkcs11.so",
              },
            ],
          },
        }),
    );

    await page.goto("/cert-sign");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    const deviceBtn = page.getByRole("radio", { name: /this device/i });
    await expect(deviceBtn).toBeEnabled({ timeout: 10_000 });
    await page
      .locator(".mantine-SegmentedControl-label", { hasText: /this device/i })
      .click();

    // No OS store: the step asks for the key's PIN up front, and the one card software found
    // goes straight to its PIN field.
    await page.getByTestId("signer-enter-pin").click({ timeout: 10_000 });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Smart card (OpenSC)");
    await expect(dialog.getByTestId("signer-pin")).toBeFocused();
  });
});

test.describe("CertSign tool - server deployment (no hardware)", () => {
  test.use({ autoGoto: false });

  test("offers Server but never 'This device' when an org cert is configured", async ({
    page,
  }) => {
    // Non-desktop instance with a configured server certificate: Upload + Server, no hardware.
    await page.route("**/api/v1/config/app-config", (route: Route) =>
      route.fulfill({
        json: {
          enableLogin: false,
          isAdmin: false,
          languages: ["en-GB"],
          defaultLocale: "en-GB",
          hardwareSigningAvailable: false,
          serverCertificateEnabled: true,
        },
      }),
    );

    await page.goto("/cert-sign");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    await expect(
      page.getByRole("radio", { name: /^upload$/i }).first(),
    ).toBeAttached({ timeout: 10_000 });
    await expect(
      page.getByRole("radio", { name: /^server$/i }).first(),
    ).toBeEnabled({ timeout: 10_000 });
    await expect(page.getByRole("radio", { name: /this device/i })).toHaveCount(
      0,
    );
  });
});

test.describe("CertSign tool - hardware signing (desktop)", () => {
  test.use({ autoGoto: false });

  test("offers 'This device' and lists Windows store certificates", async ({
    page,
  }) => {
    // Override app-config BEFORE bootstrap so hardwareSigningAvailable is true.
    await page.route("**/api/v1/config/app-config", (route: Route) =>
      route.fulfill({ json: DESKTOP_APP_CONFIG }),
    );
    await mockHardwareEndpoints(page);

    await page.goto("/cert-sign");
    await page.waitForLoadState("domcontentloaded");
    await uploadFiles(page, SAMPLE_PDF);

    // The desktop-only source appears.
    const deviceBtn = page.getByRole("radio", { name: /this device/i });
    await expect(deviceBtn).toBeEnabled({ timeout: 10_000 });
    await page
      .locator(".mantine-SegmentedControl-label", { hasText: /this device/i })
      .click();

    // Even a single enumerated cert waits for the user to pick it.
    await expect(page.getByTestId("signer-card")).toHaveCount(0);
    await page
      .getByTestId("signer-option")
      .filter({ hasText: "Anthony Stirling" })
      .click({ timeout: 10_000 });
    const card = page.getByTestId("signer-card");
    await expect(card).toHaveAttribute("data-status", "ready", {
      timeout: 10_000,
    });
    await expect(card).toContainText("Anthony Stirling");
    await expect(page.locator('[data-tour="run-button"]')).toBeEnabled();

    // The card software route sits behind a link in the picker and can be backed out of.
    await page.getByTestId("signer-change").click();
    await expect(page.getByTestId("signer-step")).toHaveAttribute(
      "data-phase",
      "picker",
    );
    await page.getByTestId("signer-key-not-listed").click();
    await expect(page.getByRole("dialog")).toContainText("Smart card (OpenSC)");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: /^cancel$/i }).click();
    await expect(card).toHaveAttribute("data-status", "ready");
  });
});
