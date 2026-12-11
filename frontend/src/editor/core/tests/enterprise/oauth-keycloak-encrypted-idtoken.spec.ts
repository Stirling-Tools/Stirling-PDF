import { test, expect } from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

/**
 * OAuth login via Keycloak when Keycloak encrypts the ID token (JWE).
 *
 * Needs the OAuth compose stack started with `start-oauth-test.sh --jwe`, so
 * Stirling-PDF uses client `stirling-pdf-client-jwe` and has
 * security.oauth2.idTokenDecryptionKey set. Skipped unless OAUTH_JWE=1.
 */
const KEYCLOAK_REALM =
  process.env.KEYCLOAK_OAUTH_REALM_URL ??
  "http://localhost:9080/realms/stirling-oauth";
const JWE_CLIENT_ID = "stirling-pdf-client-jwe";
const JWE_CLIENT_SECRET = "test-client-secret-jwe-change-in-production";

function decodeHeader(token: string): Record<string, unknown> {
  const json = Buffer.from(token.split(".")[0], "base64url").toString("utf8");
  return JSON.parse(json) as Record<string, unknown>;
}

test.describe("Enterprise OAuth (Keycloak) - encrypted ID token", () => {
  test.skip(
    process.env.OAUTH_JWE !== "1",
    "needs the stack started with start-oauth-test.sh --jwe (OAUTH_JWE=1)",
  );

  test.beforeEach(async ({ page }) => {
    await bypassOnboarding(page);
    await ensureCookieConsent(page);
  });

  test("Keycloak returns the ID token as a JWE for the JWE client", async ({
    request,
  }) => {
    const res = await request.post(
      `${KEYCLOAK_REALM}/protocol/openid-connect/token`,
      {
        form: {
          grant_type: "password",
          client_id: JWE_CLIENT_ID,
          client_secret: JWE_CLIENT_SECRET,
          username: "oauthuser@example.com",
          password: "oauthpassword",
          scope: "openid",
        },
      },
    );
    expect(res.ok()).toBeTruthy();
    const idToken = (await res.json()).id_token as string;

    expect(idToken.split(".")).toHaveLength(5);
    expect(decodeHeader(idToken)).toMatchObject({
      alg: "RSA-OAEP-256",
      enc: "A256CBC-HS512",
    });
  });

  test("SSO login completes with an encrypted ID token", async ({ page }) => {
    test.setTimeout(120_000);

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const keycloakBtn = page
      .locator('a[href*="oauth2/authorization/keycloak"]')
      .or(page.getByRole("button", { name: /keycloak|continue with/i }))
      .first();
    await expect(keycloakBtn).toBeVisible({ timeout: 10_000 });
    await keycloakBtn.click();

    // Proves Stirling-PDF is wired to the client whose ID tokens are encrypted
    await page.waitForURL(/\/realms\/stirling-oauth\/protocol\/openid-connect/);
    expect(new URL(page.url()).searchParams.get("client_id")).toBe(
      JWE_CLIENT_ID,
    );
    await page.locator("#username").fill("oauthuser@example.com");
    await page.locator("#password").fill("oauthpassword");
    await page.locator('input[type="submit"], button[type="submit"]').click();

    await page.waitForURL((url) => !url.pathname.includes("/login"), {
      timeout: 30_000,
    });
    expect(page.url()).not.toContain("errorOAuth");
    await expect(
      page.locator('[data-testid="config-button"]').first(),
    ).toBeVisible({ timeout: 15_000 });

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
});
