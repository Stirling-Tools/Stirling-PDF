import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

async function createPasswordUser(
  request: APIRequestContext,
  username: string,
) {
  const login = await request.post("/api/v1/auth/login", {
    data: { username: "admin", password: "stirling" },
  });
  expect(login.ok(), `admin sign-in returned HTTP ${login.status()}`).toBe(
    true,
  );
  const headers = {
    Authorization: `Bearer ${(await login.json()).session.access_token}`,
  };
  await request.post(`/api/v1/user/admin/deleteUser/${username}`, { headers });
  const created = await request.post("/api/v1/user/admin/saveUser", {
    headers,
    form: {
      username,
      password: "local-password-1234",
      role: "ROLE_USER",
      authType: "web",
    },
  });
  expect(created.ok(), `saveUser returned HTTP ${created.status()}`).toBe(true);
}

async function signInAtKeycloak(
  page: Page,
  username: string,
  password: string,
) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });

  const samlBtn = page
    .locator('a[href*="saml"], a[href*="saml2"]')
    .or(page.getByRole("button", { name: /saml|authentik|keycloak/i }))
    .first();
  await expect(samlBtn).toBeVisible({ timeout: 10_000 });
  await samlBtn.click();

  await page.waitForURL(/\/realms\/stirling-saml\//, { timeout: 30_000 });
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator('input[type="submit"], button[type="submit"]').click();
}

test.describe("Enterprise SAML (Keycloak) — refused sign-in", () => {
  test.beforeEach(async ({ page }) => {
    await bypassOnboarding(page);
    await ensureCookieConsent(page);
  });

  test("SAML sign-in for a password account is refused and ends the session", async ({
    page,
    request,
  }) => {
    test.setTimeout(30_000);
    await createPasswordUser(request, "samllocaluser");

    await signInAtKeycloak(page, "samllocaluser", "samllocalpassword");

    await page.waitForURL(/\/login\?errorOAuth=userAlreadyExistsWeb$/, {
      timeout: 15_000,
    });
    expect(
      await page.evaluate(() => localStorage.getItem("stirling_jwt")),
    ).toBeNull();
    const me = await page.request.get("/api/v1/auth/me");
    expect(me.status()).not.toBe(200);
  });
});
