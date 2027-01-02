import { appendFileSync } from "node:fs";
import type { Locator, Page } from "playwright";
import { measure } from "./measure.ts";

/** Runs on every page a tester opens, through the browser server's --init-page. */
export default async ({ page }: { page: Page }) => {
  await maskLicence(page);
  moveLikeAPerson(page);
  measureOnScreenshot(page);
};

// Admin endpoints return the licence key in full, and screenshots from this repo's runs are public.
async function maskLicence(page: Page) {
  const key = process.env.PREMIUM_KEY;
  if (!key && process.env.LICENSED) throw new Error("The licence key cannot be hidden, so no page may open");
  if (!key) return;
  await page.context().route("**/api/v1/**/*{admin,licen,premium,config,settings}*{,/**}", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll(key, "licence-hidden") });
  });
}

const STEPS = 20;

/** Playwright jumps straight to its target. Moving there in steps sets off the hover effects a person would. */
function moveLikeAPerson(page: Page) {
  const move = page.mouse.move.bind(page.mouse);
  page.mouse.move = (x, y, options) => move(x, y, { steps: STEPS, ...options });
  const proto: Locator & { paced?: boolean } = Object.getPrototypeOf(page.locator("body"));
  if (proto.paced) return;
  proto.paced = true;
  const { click, dblclick, dragTo, hover, tap } = proto;
  const touch = new WeakMap<object, Promise<boolean>>();
  const isPhone = (p: Page) => touch.get(p) ?? touch.set(p, p.evaluate(() => navigator.maxTouchPoints > 0)).get(p)!;
  proto.click = async function (this: Locator, options = {}) {
    if (!options.button && !options.clickCount && (await isPhone(this.page()))) return tap.call(this, { timeout: options.timeout });
    return click.call(this, { steps: STEPS, ...options });
  };
  proto.dblclick = function (this: Locator, options) { return dblclick.call(this, { steps: STEPS, ...options }); };
  proto.dragTo = function (this: Locator, target, options) { return dragTo.call(this, target, { steps: STEPS, ...options }); };
  proto.hover = async function (this: Locator, options) {
    const box = await this.boundingBox(options);
    if (box) await this.page().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    return hover.call(this, options);
  };
}

/** A tester takes a screenshot at each state worth looking at, so that is when to measure it. */
function measureOnScreenshot(page: Page) {
  const file = process.env.MEASURE_FILE;
  if (!file) return;
  const screenshot = page.screenshot.bind(page);
  page.screenshot = async (options) => {
    const image = await screenshot(options);
    const late = new Promise<never>((_, reject) => setTimeout(reject, 8000, new Error("too slow")).unref());
    try {
      const url = new URL(page.url());
      const problems = await Promise.race([measure(page), late]);
      appendFileSync(file, problems.map((p) => `${JSON.stringify({ ...p, port: url.port, screen: url.pathname })}\n`).join(""));
    } catch {
      // A page that is navigating cannot be measured. The screenshot matters more.
    }
    return image;
  };
}
