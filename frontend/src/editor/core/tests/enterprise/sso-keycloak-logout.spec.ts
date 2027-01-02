import { test, expect, type Page } from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

/**
 * Signing out of Stirling must also end the Keycloak session (SAML single logout / OIDC
 * RP-initiated logout). Needs the keycloak-saml or keycloak-oauth compose stack on :8080/:9080.
 */
const KEYCLOAK = process.env.KEYCLOAK_URL ?? "http://localhost:9080";

async function realmIsUp(page: Page, realm: string): Promise<boolean> {
  try {
    const res = await page.request.get(`${KEYCLOAK}/realms/${realm}`);
    return res.ok();
  } catch {
    return false;
  }
}

async function logOutFromMenu(page: Page): Promise<void> {
  await page.locator('[data-testid="config-button"]').first().click();
  await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
}

async function expectBackOnStirlingLoggedOut(page: Page): Promise<void> {
  const stirling = new URL(
    test.info().project.use.baseURL ?? "http://localhost:8080",
  );
  await page.waitForURL(
    (url) => url.origin === stirling.origin && url.pathname.endsWith("/login"),
    { timeout: 30_000 },
  );
}

test.describe("Enterprise SSO logout ends the Keycloak session", () => {
  test.beforeEach(async ({ page }) => {
    await bypassOnboarding(page);
    await ensureCookieConsent(page);
  });

  test("SAML: Log out runs single logout at Keycloak", async ({ page }) => {
    test.skip(
      !(await realmIsUp(page, "stirling-saml")),
      "keycloak-saml stack not running",
    );
    test.setTimeout(120_000);

    const samlButton = () =>
      page
        .locator('a[href*="saml"], a[href*="saml2"]')
        .or(page.getByRole("button", { name: /saml|authentik|keycloak/i }))
        .first();

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await samlButton().click();
    await page.waitForURL(/\/realms\/stirling-saml\//, { timeout: 30_000 });
    await page.locator("#username").fill("samluser");
    await page.locator("#password").fill("samlpassword");
    await page.locator('input[type="submit"], button[type="submit"]').click();
    await expect(
      page.locator('[data-testid="config-button"]').first(),
    ).toBeVisible({ timeout: 30_000 });

    // SP -> Keycloak LogoutRequest -> Keycloak LogoutResponse -> /logout/saml2/slo -> /login
    const sawIdp = page.waitForRequest((req) =>
      new URL(req.url()).pathname.endsWith(
        "/realms/stirling-saml/protocol/saml",
      ),
    );
    await logOutFromMenu(page);
    await sawIdp;
    await expectBackOnStirlingLoggedOut(page);

    // Keycloak must ask for credentials again rather than silently signing back in
    await samlButton().click();
    await page.waitForURL(/\/realms\/stirling-saml\//, { timeout: 30_000 });
    await expect(page.locator("#username")).toBeVisible({ timeout: 15_000 });
  });

  test("OAuth/OIDC: Log out ends the Keycloak session via end_session_endpoint", async ({
    page,
  }) => {
    test.skip(
      !(await realmIsUp(page, "stirling-oauth")),
      "keycloak-oauth stack not running",
    );
    test.setTimeout(120_000);

    const keycloakButton = () =>
      page
        .locator('a[href*="oauth2/authorization/keycloak"]')
        .or(page.getByRole("button", { name: /keycloak/i }))
        .first();

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await keycloakButton().click();
    await page.waitForURL(/\/realms\/stirling-oauth\/protocol\/openid-connect/);
    await page.locator("#username").fill("oauthuser@example.com");
    await page.locator("#password").fill("oauthpassword");
    await page.locator('input[type="submit"], button[type="submit"]').click();
    await expect(
      page.locator('[data-testid="config-button"]').first(),
    ).toBeVisible({ timeout: 30_000 });

    // Match by path: CI's Keycloak advertises kubernetes.docker.internal, not localhost
    const sawEndSession = page.waitForRequest((req) =>
      new URL(req.url()).pathname.endsWith(
        "/realms/stirling-oauth/protocol/openid-connect/logout",
      ),
    );
    await logOutFromMenu(page);
    expect((await sawEndSession).url()).toContain("id_token_hint=");
    await expectBackOnStirlingLoggedOut(page);

    await keycloakButton().click();
    await page.waitForURL(/\/realms\/stirling-oauth\/protocol\/openid-connect/);
    await expect(page.locator("#username")).toBeVisible({ timeout: 15_000 });
  });
});
