import { test, expect } from "@editor/tests/helpers/stub-test-base";
import type { Page } from "@playwright/test";

/**
 * The admin "Hide unavailable tools" switch is a policy: on, it hides disabled
 * tools for every user, whatever they chose in their own settings.
 */

test.use({
  autoGoto: false,
  seedJwt: true,
  stubOptions: {
    enableLogin: true,
    endpointsAvailability: {
      "add-watermark": { enabled: false },
      automate: { enabled: false },
    },
  },
});

async function openEditor(page: Page, hideUnavailableTools: boolean) {
  await page.route("**/api/v1/config/app-config", (route) =>
    route.fulfill({
      json: {
        enableLogin: true,
        isAdmin: false,
        languages: ["en-US"],
        defaultLocale: "en-US",
        defaultHideUnavailableTools: hideUnavailableTools,
      },
    }),
  );
  // The user's own choice, which the policy has to win over.
  await page.addInitScript(() => {
    localStorage.setItem(
      "stirlingpdf_preferences",
      JSON.stringify({ hideUnavailableTools: false }),
    );
  });
  await page.goto("/editor", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('[data-tour="tool-button-compress"]'),
  ).toBeVisible();
}

const rail = (page: Page) =>
  page.getByRole("navigation", { name: "Quick navigation" });

test("hides disabled tools from a user who turned hiding off when the admin enforces it", async ({
  page,
}) => {
  await openEditor(page, true);

  await expect(page.locator('[data-tour="tool-button-watermark"]')).toHaveCount(
    0,
  );
  await expect(
    rail(page).getByRole("button", { name: "Automate", exact: true }),
  ).toHaveCount(0);
});

test("greys out disabled tools when the admin leaves the choice to users", async ({
  page,
}) => {
  await openEditor(page, false);

  await expect(
    page.locator('[data-tour="tool-button-watermark"]').first(),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    rail(page).getByRole("button", { name: "Automate", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
});
