import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "playwright";

export interface Problem { kind: string; where: string; detail: string; key: string }

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const problem = (kind: string, where: string, detail: string): Problem => {
  const at = where.replace(/\s+/g, " ").trim().slice(0, 160);
  // Generated ids and counts differ on every load and would make one problem look like many.
  const stable = at.replace(/ (src|href|id|for|style|class|aria-[a-z]+by|aria-controls)="[^"]*"?/g, "").replace(/mantine-\w+|:r\w+:|\d+/g, "#");
  return { kind, where: at, detail: detail.slice(0, 300), key: `${kind}|${stable}` };
};

/** Measured twice, so something still fading or sliding into place is not reported. */
export async function measure(page: Page): Promise<Problem[]> {
  const first = await measureOnce(page);
  if (!first.length) return first;
  await page.waitForTimeout(700);
  const still = new Set((await measureOnce(page)).map((p) => p.key));
  return first.filter((p) => still.has(p.key));
}

/** Accessibility rules, contrast, cut-off text, overlaps and overflow on the screen now. */
async function measureOnce(page: Page): Promise<Problem[]> {
  // Evaluated, not added as a script tag, so the app's content security policy cannot block it.
  await page.evaluate(`window.axe || (() => { ${axe} })()`);
  const rules = await page.evaluate(async () => {
    const run = (window as any).axe.run(document, {
      resultTypes: ["violations"],
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
    });
    return (await run).violations.flatMap((v: any) => v.nodes.slice(0, 5).map((n: any) => ({
      rule: v.id, help: v.help, html: n.html, data: n.any[0]?.data,
    })));
  });
  const layout = await page.evaluate(readLayout);
  return [
    ...rules.map((r: any) => r.rule === "color-contrast"
      ? problem("low contrast", r.html, `${r.data?.contrastRatio}:1, needs ${r.data?.expectedContrastRatio} (${r.data?.fgColor} on ${r.data?.bgColor})`)
      : problem(r.rule, r.html, r.help)),
    ...layout.map(([kind, where, detail]) => problem(kind, where, detail)),
  ];
}

/** Runs in the page, so it cannot use anything outside itself. */
function readLayout() {
  const found: [string, string, string][] = [];
  const shown = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const name = (el: Element) => `<${el.tagName.toLowerCase()}> ${(el.getAttribute("aria-label") || el.textContent || el.id || "").trim().slice(0, 60)}`;
  const clips = (value: string) => value === "hidden" || value === "clip";
  const scrolls = (value: string) => value === "auto" || value === "scroll";

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement!;
    const words = walker.currentNode.textContent!.trim();
    if (words.length < 2 || !shown(el) || el.closest("script,style,svg,canvas,.textLayer,[aria-hidden=true]")) continue;
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    const text = range.getBoundingClientRect();
    if (text.width < 4) continue;
    for (let box: HTMLElement | null = el; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      const edge = box.getBoundingClientRect();
      if (scrolls(style.overflowX) || edge.width < 5 || edge.height < 5) break;
      if (!clips(style.overflowX) && !clips(style.overflowY)) continue;
      const inView = text.left < edge.right && text.right > edge.left && text.top < edge.bottom && text.bottom > edge.top;
      const over = clips(style.overflowX) ? Math.max(text.right - edge.right, edge.left - text.left) : 0;
      const under = clips(style.overflowY) && style.webkitLineClamp === "none" ? text.bottom - edge.bottom : 0;
      // Long names are shortened on purpose. A short label on a control never should be.
      const onPurpose = style.textOverflow === "ellipsis" && !(words.length < 25 && el.closest("button,a,label,[role=tab]"));
      if (!inView || onPurpose) break;
      if (over > 3 || under > 5) {
        found.push(["cut-off text", name(el), `${Math.round(Math.max(over, under))}px of "${words.slice(0, 60)}" is hidden`]);
        break;
      }
    }
  }

  const controls = [...document.querySelectorAll("button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=menuitem]")].filter(shown);
  const floating = "[role=dialog],[role=menu],[role=listbox],[role=tooltip],[data-floating-ui-portal]";
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.width < 5 || r.height < 5) continue;
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    if ((x < 0 || x > innerWidth || r.right > innerWidth + 3) && r.top < innerHeight && r.bottom > 0) {
      let box = el.parentElement;
      while (box && !scrolls(getComputedStyle(box).overflowX) && !clips(getComputedStyle(box).overflowX)) box = box.parentElement;
      if (!box || box === document.body || box === document.documentElement) found.push(["runs off the screen", name(el), `ends at ${Math.round(r.right)}px on a ${innerWidth}px screen`]);
      continue;
    }
    const cover = document.elementFromPoint(x, y)?.closest("button,a[href],input,select,textarea,[role=button]");
    if (!cover || cover === el || cover.contains(el) || el.contains(cover) || cover.closest(floating) || cover.closest("label")?.contains(el)) continue;
    // A list scrolling under a fixed bar is normal: the person can scroll it back out.
    let scroller = el.parentElement;
    while (scroller && !(scrolls(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
    if (scroller && !scroller.contains(cover)) continue;
    found.push(["covered control", name(el), `${name(cover)} sits on top of it`]);
  }

  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 2) found.push(["page scrolls sideways", location.pathname, `${wide}px wider than the screen`]);
  return found;
}

/** Tabs through the page like a keyboard user, looking for invisible focus and traps. */
export async function keyboard(page: Page, presses = 50): Promise<Problem[]> {
  const found: Problem[] = [];
  const visited: string[] = [];
  const look = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return;
    const read = () => [el, el.parentElement!].flatMap((e) => {
      const s = getComputedStyle(e);
      return [s.outlineStyle, s.outlineWidth, s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine];
    }).join();
    const r = el.getBoundingClientRect();
    const name = `<${el.tagName.toLowerCase()}> ${(el.getAttribute("aria-label") || el.textContent || el.id).trim().slice(0, 60)}`;
    const style = read();
    (el as HTMLElement).blur();
    const plain = read();
    (el as HTMLElement).focus({ preventScroll: true });
    return { name, seen: r.width > 1 && r.height > 1 && el.checkVisibility(), marked: style !== plain, at: `${name}@${Math.round(r.x)},${Math.round(r.y)}` };
  });
  await page.addStyleTag({ content: "*{transition:none!important}" });
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    const focus = await look();
    if (!focus) continue;
    if (!visited.includes(focus.at)) {
      if (!focus.seen) found.push(problem("focus goes somewhere invisible", focus.name, "Tab lands on an element that is not on screen"));
      else if (!focus.marked) found.push(problem("no visible focus", focus.name, "Nothing shows that the keyboard is on this control"));
    }
    visited.push(focus.at);
  }
  const last = new Set(visited.slice(-20));
  const total = await page.locator("button:visible:enabled, a[href]:visible, input:visible:enabled").count();
  if (visited.length >= 20 && last.size < 3 && total > 6) found.push(problem("keyboard trap", [...last][0].split("@")[0], "Tab never leaves this control"));
  return found;
}

/** One entry per problem, with the screens it was seen on. */
export function group<T extends Problem & { screen: string }>(all: T[]) {
  const seen = new Map<string, Problem & { screens: string[] }>();
  for (const { screen, ...p } of all) {
    const hit = seen.get(p.key) ?? seen.set(p.key, { ...p, screens: [] }).get(p.key)!;
    if (!hit.screens.includes(screen)) hit.screens.push(screen);
  }
  return [...seen.values()];
}
