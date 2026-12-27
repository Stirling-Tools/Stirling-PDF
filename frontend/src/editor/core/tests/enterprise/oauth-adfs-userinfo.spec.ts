import { test, expect, type Page } from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

/**
 * OIDC login against an AD FS-style provider: claims are issued in the ID token only and
 * /userinfo returns just `sub`. Uses the `stirling-oauth-adfs` realm from
 * testing/compose/keycloak-realm-oauth-adfs.json, registered as the generic `adfs` provider.
 */
async function signInViaAdfs(page: Page, username: string, password: string) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  const adfsBtn = page
    .locator('a[href*="oauth2/authorization/adfs"]')
    .or(page.getByRole("button", { name: /adfs/i }))
    .first();
  await expect(adfsBtn).toBeVisible({ timeout: 10_000 });
  await adfsBtn.click();

  await page.waitForURL(
    /\/realms\/stirling-oauth-adfs\/protocol\/openid-connect/,
  );
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator('input[type="submit"], button[type="submit"]').click();
}

test.describe("Enterprise OAuth (AD FS-style sparse userinfo)", () => {
  test.beforeEach(async ({ page }) => {
    await bypassOnboarding(page);
    await ensureCookieConsent(page);
  });

  test("signs in when the username claim is only in the ID token", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInViaAdfs(page, "adfsuser", "adfspassword");

    await page.waitForURL((url) => !url.pathname.includes("/login"), {
      timeout: 30_000,
    });
    await expect(
      page.locator('[data-testid="config-button"]').first(),
    ).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-testid="config-button"]').first().click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    await page
      .getByText(/account settings/i)
      .first()
      .click();
    await expect(page.getByText(/adfsuser@example\.com/i).first()).toBeVisible({
      timeout: 10_000,
    });
  });

  test("rejects sign-in when neither the ID token nor userinfo has the username claim", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInViaAdfs(page, "noemailuser", "noemailpassword");

    await page.waitForURL(/errorOAuth=/, { timeout: 30_000 });
    await expect(page.locator('[data-testid="config-button"]')).toHaveCount(0);
  });
});
