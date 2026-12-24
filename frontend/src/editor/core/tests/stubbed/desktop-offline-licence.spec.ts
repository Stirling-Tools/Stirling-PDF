import type { Page } from "@playwright/test";
import { test, expect } from "@editor/tests/helpers/stub-test-base";
import { installTauri } from "@editor/tests/helpers/tauriDiskStub";

// The real desktop build on a machine that was signed in to Stirling Cloud when
// an offline licence key was provisioned.

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.sig`;
}

const CLOUD_TOKEN = jwt({
  sub: "5f0c2a7e-0000-4000-8000-000000000001",
  email: "alice@example.com",
  role: "authenticated",
  exp: 4_102_444_800,
});

test.use({ autoGoto: false });

async function start(page: Page, localProcessingOnly: boolean) {
  await installTauri(page, {
    connection: {
      mode: "saas",
      server_config: { url: "https://cloud.test" },
      lock_connection_mode: false,
      require_sign_in: false,
      local_processing_only: localProcessingOnly,
      licensed: true,
    },
    commands: {
      get_auth_token: CLOUD_TOKEN,
      get_refresh_token: null,
      get_user_info: { username: "alice", email: "alice@example.com" },
    },
  });
  await page.addInitScript((token) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("stirling_jwt", token);
  }, CLOUD_TOKEN);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("config-button")).toBeVisible({
    timeout: 30_000,
  });
}

for (const localProcessingOnly of [true, false]) {
  test.describe(`offline licence, localProcessingOnly=${localProcessingOnly}`, () => {
    test("ends the cloud session", async ({ page }) => {
      await start(page, localProcessingOnly);
      const state = await page.evaluate(() => ({
        jwt: localStorage.getItem("stirling_jwt"),
        local: localStorage.getItem("stirling-local-mode"),
        invoked: Reflect.get(window, "__invoked") as string[],
      }));
      expect(state.jwt).toBeNull();
      expect(state.local).toBe("true");
      expect(state.invoked).toContain("clear_auth_token");
      expect(state.invoked).toContain("clear_user_info");
    });

    test("offers no sign-in, connection or mode name", async ({ page }) => {
      await start(page, localProcessingOnly);
      await page.getByTestId("config-button").getByRole("button").click();
      const menu = page.locator(".quick-nav-account-menu");
      await expect(menu.getByRole("menuitem").first()).toHaveText("Settings");
      await expect(menu).not.toContainText(
        /Local mode|Sign in|Connection Mode/,
      );
      await expect(page.getByText("Sign in to unlock all tools.")).toHaveCount(
        0,
      );

      await menu.getByRole("menuitem").first().click();
      await expect(page).toHaveURL(/\/settings/);
      await expect(page.getByText("Preferences").first()).toBeVisible();
      await expect(page.getByText("Connection Mode")).toHaveCount(0);
    });

    test("lists Automate nowhere", async ({ page }) => {
      await start(page, localProcessingOnly);
      await expect(
        page.getByText("Merge", { exact: true }).first(),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Automate", { exact: true })).toHaveCount(0);

      const search = page.getByRole("combobox").first();
      await search.click();
      await search.fill("automate");
      await expect(page.locator('[role="listbox"]').first()).toBeVisible();
      await expect(page.getByText("Automate", { exact: true })).toHaveCount(0);
    });
  });
}
