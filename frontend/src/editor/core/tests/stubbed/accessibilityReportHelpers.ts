import type { Locator } from "@playwright/test";
import { expect } from "@editor/tests/helpers/stub-test-base";

/**
 * Opens a report section and waits for its body to finish growing. A click
 * inside a body still opening can land mid-scroll as the panel re-anchors, so
 * press and release hit different elements and nothing toggles.
 */
export async function expandFully(toggle: Locator) {
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const bodyId = await toggle.getAttribute("aria-controls");
  const body = toggle.page().locator(`[id="${bodyId}"]`);
  await expect
    .poll(() => body.evaluate((element) => element.getAnimations().length))
    .toBe(0);
}
