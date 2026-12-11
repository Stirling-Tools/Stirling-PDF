/**
 * The assistant's visible presence while it works the UI: a cursor that travels to each control
 * it touches, and a caption saying what it is doing. State
 * lives outside React so the action runner can await each move without re-rendering the chat.
 */

export interface PresenceRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PresenceState {
  cursorVisible: boolean;
  cursorX: number;
  cursorY: number;
  caption: string | null;
  /** Bumped on every arrival so the ripple animation restarts. */
  arrival: number;
  travelMs: number;
}

const TRAVEL_MS = 460;
const QUICK_TRAVEL_MS = 260;
const APPEAR_TIMEOUT_MS = 1200;
const MAX_SETTLE_FRAMES = 20;
const TOUCH_MS = 1400;

let state: PresenceState = {
  cursorVisible: false,
  cursorX: 0,
  cursorY: 0,
  caption: null,
  arrival: 0,
  travelMs: TRAVEL_MS,
};
const listeners = new Set<() => void>();

function update(patch: Partial<PresenceState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

function rectOf(element: Element): PresenceRect {
  const { top, left, width, height } = element.getBoundingClientRect();
  return { top, left, width, height };
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function sameRect(a: PresenceRect, b: PresenceRect): boolean {
  return (
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

/** The element's box once it has stopped moving (panels animate in), or after ~20 frames. */
async function settledRect(element: Element): Promise<PresenceRect> {
  let previous = rectOf(element);
  for (let frame = 0; frame < MAX_SETTLE_FRAMES; frame++) {
    await nextFrame();
    const current = rectOf(element);
    if (sameRect(previous, current)) return current;
    previous = current;
  }
  return previous;
}

function centreOf(rect: PresenceRect): { cursorX: number; cursorY: number } {
  return {
    cursorX: rect.left + rect.width / 2,
    cursorY: rect.top + rect.height / 2,
  };
}

function isOnScreen(element: Element): boolean {
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
}

/**
 * The first on-screen element matching `selector`, waiting frame by frame for it to appear (a
 * panel that has just been asked to open), or null after about a second.
 */
export async function waitForVisible(
  selector: string,
): Promise<Element | null> {
  const deadline = performance.now() + APPEAR_TIMEOUT_MS;
  for (;;) {
    const found = findVisible(selector);
    if (found || performance.now() > deadline) return found;
    await nextFrame();
  }
}

/** First element matching any selector, in order, that is actually laid out on screen. */
export function findVisible(...selectors: string[]): Element | null {
  for (const selector of selectors) {
    const match = Array.from(document.querySelectorAll(selector)).find(
      isOnScreen,
    );
    if (match) return match;
  }
  return null;
}

export const aiPresence = {
  getState(): PresenceState {
    return state;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Places the cursor on `origin` (the chat input) without animating, ready to set off. */
  appear(origin: Element | null): void {
    const rect = origin ? rectOf(origin) : null;
    update({
      cursorVisible: true,
      cursorX: rect ? rect.left + rect.width / 2 : window.innerWidth - 80,
      cursorY: rect ? rect.top + rect.height / 2 : window.innerHeight - 80,
      caption: null,
    });
  },

  /**
   * Moves the cursor onto the centre of `target` with a caption, once the target has stopped
   * moving, and marks it so it glows. With no target the cursor stays put and only the caption
   * changes: it never stands in for a missing control by pointing somewhere near it.
   */
  async reach(
    target: Element | null,
    caption: string,
    { quick = false }: { quick?: boolean } = {},
  ): Promise<void> {
    if (!target) {
      update({ caption });
      return;
    }
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    const travelMs = quick ? QUICK_TRAVEL_MS : TRAVEL_MS;
    update({ ...centreOf(await settledRect(target)), caption, travelMs });
    if (!prefersReducedMotion()) await wait(travelMs);
    // The target can move during the flight (a panel still opening); finish on where it is now.
    update({
      ...centreOf(await settledRect(target)),
      arrival: state.arrival + 1,
    });
    target.setAttribute("data-ai-touch", "");
    setTimeout(() => target.removeAttribute("data-ai-touch"), TOUCH_MS);
  },

  async rest(): Promise<void> {
    if (!prefersReducedMotion()) await wait(600);
    update({ cursorVisible: false, caption: null });
  },
};
