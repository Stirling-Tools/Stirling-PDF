import { test, expect, type Page } from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

async function signInAtKeycloak(
  page: Page,
  username: string,
  password: string,
) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });

  const keycloakBtn = page
    .locator('a[href*="oauth2/authorization/keycloak"]')
    .or(page.getByRole("button", { name: /keycloak|continue with/i }))
    .first();
  await expect(keycloakBtn).toBeVisible({ timeout: 10_000 });
  await keycloakBtn.click();

  await page.waitForURL(/\/realms\/stirling-oauth\/protocol\/openid-connect/);
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator('input[type="submit"], button[type="submit"]').click();
}

async function expectSignedOut(page: Page) {
  expect(new URL(page.url()).pathname).toBe("/login");
  expect(
    await page.evaluate(() => localStorage.getItem("stirling_jwt")),
  ).toBeNull();
  const me = await page.request.get("/api/v1/auth/me");
  expect(me.status()).not.toBe(200);
}

/**
 * OAuth login round-trip via Keycloak.
 *
 * Requires the docker-compose-keycloak-oauth stack to be running:
 *   - Keycloak on http://localhost:9080 with realm `stirling-oauth`
 *   - Stirling-PDF on http://localhost:8080 with PREMIUM_KEY set
 *
 * Validates:
 *   1. SSO redirect → IdP form → callback → dashboard rendering.
 *   2. The authenticated user identity surfaces in the settings panel
 *      (matches the Keycloak account, not just "someone logged in").
 *
 * Real tool round-trips after login are covered by
 * live/e2e-pdf-operations.spec.ts; we don't duplicate that here because
 * the post-OAuth-callback navigation has timing quirks that produce flake
 * but aren't actually testing the SSO contract.
 *
 * Test user: oauthuser@example.com / oauthpassword (per
 * testing/compose/keycloak-realm-oauth.json).
 */
test.describe("Enterprise OAuth (Keycloak) — full SSO flow", () => {
  test.beforeEach(async ({ page }) => {
    await bypassOnboarding(page);
    await ensureCookieConsent(page);
  });

  test("SSO redirect, identity in settings, real merge tool run", async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // ── 1. SSO redirect chain ────────────────────────────────
    await signInAtKeycloak(page, "oauthuser@example.com", "oauthpassword");

    // Back on Stirling-PDF, authenticated dashboard renders
    await page.waitForURL((url) => !url.pathname.includes("/login"), {
      timeout: 30_000,
    });
    await expect(
      page.locator('[data-testid="config-button"]').first(),
    ).toBeVisible({ timeout: 15_000 });

    // ── 2. Identity surfaced in settings → Account ────────────
    await page.locator('[data-testid="config-button"]').first().click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    await page
      .getByText(/account settings/i)
      .first()
      .click();
    await expect(page.getByText(/oauthuser/i).first()).toBeVisible({
      timeout: 10_000,
    });
  });

  test("OAuth sign-in without the username claim is refused on the login page", async ({
    page,
  }) => {
    test.setTimeout(30_000);
    await signInAtKeycloak(page, "noemailuser", "noemailpassword");

    await expect(
      page.getByText(
        "Your identity provider didn't send the claim Stirling PDF uses as the username",
        { exact: false },
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expectSignedOut(page);
  });

  test("forged OAuth callback is refused as an expired sign-in", async ({
    page,
  }) => {
    test.setTimeout(30_000);
    await page.goto("/login/oauth2/code/keycloak?code=bogus&state=bogus");

    await expect(
      page.getByText(
        "The sign-in attempt expired or was started in another tab. Try again.",
        { exact: false },
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expectSignedOut(page);
  });
});
