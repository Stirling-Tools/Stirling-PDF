import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { ensureCookieConsent } from "@editor/tests/helpers/login";
import { bypassOnboarding } from "@editor/tests/helpers/api-stubs";

const ADMIN = "admin";
const ADMIN_PASSWORD = "stirling";

interface AuditRow {
  id: string;
  eventType: string;
  username: string;
  details: Record<string, unknown>;
}

async function adminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post("/api/v1/auth/login", {
    data: { username: ADMIN, password: ADMIN_PASSWORD },
  });
  expect(res.ok(), `admin sign-in returned HTTP ${res.status()}`).toBe(true);
  return (await res.json()).session.access_token;
}

async function signInRows(
  request: APIRequestContext,
  token: string,
): Promise<AuditRow[]> {
  const res = await request.get(
    "/api/v1/proprietary/ui-data/audit-events?pageSize=100&eventType=USER_LOGIN&eventType=USER_FAILED_LOGIN",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(res.ok(), `audit-events returned HTTP ${res.status()}`).toBe(true);
  return (await res.json()).events;
}

async function rowsAfter(
  request: APIRequestContext,
  token: string,
  baseline: number,
): Promise<AuditRow[]> {
  const rows = await signInRows(request, token);
  return rows
    .filter((row) => Number(row.id) > baseline)
    .sort((a, b) => Number(a.id) - Number(b.id));
}

async function latestRowId(
  request: APIRequestContext,
  token: string,
): Promise<number> {
  const rows = await signInRows(request, token);
  return Math.max(0, ...rows.map((row) => Number(row.id)));
}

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

test.describe("Enterprise OAuth (Keycloak) — sign-in audit", () => {
  test("a wrong then right password is audited as a failed then a successful login", async ({
    request,
  }) => {
    test.setTimeout(30_000);
    const token = await adminToken(request);
    const baseline = await latestRowId(request, token);
    const wrongPassword = `wrong-${Date.now()}`;

    const failed = await request.post("/api/v1/auth/login", {
      data: { username: ADMIN, password: wrongPassword },
    });
    expect(failed.status()).toBe(401);
    const succeeded = await request.post("/api/v1/auth/login", {
      data: { username: ADMIN, password: ADMIN_PASSWORD },
    });
    expect(succeeded.ok()).toBe(true);

    await expect
      .poll(async () => {
        const rows = await rowsAfter(request, token, baseline);
        const failedIndex = rows.findIndex(
          (row) =>
            row.eventType === "USER_FAILED_LOGIN" &&
            row.details.attemptedUsername === ADMIN,
        );
        if (failedIndex < 0) {
          return null;
        }
        const login = rows
          .slice(failedIndex + 1)
          .find(
            (row) => row.eventType === "USER_LOGIN" && row.username === ADMIN,
          );
        return {
          failedPrincipal: rows[failedIndex].username,
          failedStatus: rows[failedIndex].details.status,
          loginStatus: login?.details.status ?? null,
        };
      })
      .toEqual({
        failedPrincipal: "anonymousUser",
        failedStatus: "failure",
        loginStatus: "success",
      });

    for (const row of await rowsAfter(request, token, baseline)) {
      const data = JSON.stringify(row.details);
      expect(data).not.toContain(wrongPassword);
      expect(data).not.toContain(ADMIN_PASSWORD);
    }
  });

  test("an OAuth sign-in is audited as a login by the SSO user", async ({
    page,
    request,
  }) => {
    test.setTimeout(30_000);
    const token = await adminToken(request);
    const baseline = await latestRowId(request, token);

    await bypassOnboarding(page);
    await ensureCookieConsent(page);
    await signInAtKeycloak(page, "oauthadmin@example.com", "oauthadminpass");
    await page.waitForURL((url) => !url.pathname.includes("/login"), {
      timeout: 15_000,
    });

    await expect
      .poll(async () =>
        (await rowsAfter(request, token, baseline)).map((row) => ({
          eventType: row.eventType,
          username: row.username,
        })),
      )
      .toContainEqual({
        eventType: "USER_LOGIN",
        username: "oauthadmin@example.com",
      });
  });
});
