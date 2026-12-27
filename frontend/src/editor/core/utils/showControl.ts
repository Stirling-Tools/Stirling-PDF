import "@editor/utils/showControl.css";

/** Tried in order, so a field's input wins over the help icon in its label, and a chosen tag over the others. */
const FOCUSABLE = [
  "input, textarea, select",
  'button[data-active="true"]',
  "button",
  "[tabindex]",
];
const FLASH_CLASS = "control-flash";

/** Focuses `el`, or the first control inside it, and scrolls to and flashes it. */
export function showControl(el: HTMLElement): void {
  const focusable = FOCUSABLE.map((selector) =>
    el.matches(selector) ? el : el.querySelector<HTMLElement>(selector),
  ).find((candidate) => candidate !== null);
  focusable?.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
  el.classList.remove(FLASH_CLASS);
  // Reading layout restarts the animation when the same control flashes twice in a row.
  void el.offsetWidth;
  el.classList.add(FLASH_CLASS);
  el.addEventListener("animationend", () => el.classList.remove(FLASH_CLASS), {
    once: true,
  });
}
