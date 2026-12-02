/**
 * The assistant's visible presence while it works the UI: a cursor that travels to each control
 * it touches, a caption saying what it is doing, and a sheen over what it just filled in. State
 * lives outside React so the action runner can await each move without re-rendering the chat.
 */

export interface PresenceRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PresenceSheen {
  id: number;
  rect: PresenceRect;
}

export interface PresenceState {
  cursorVisible: boolean;
  cursorX: number;
  cursorY: number;
  caption: string | null;
  /** Bumped on every arrival so the ripple animation restarts. */
  arrival: number;
  sheens: PresenceSheen[];
}

const TRAVEL_MS = 560;
const TOUCH_MS = 1400;
const SHEEN_MS = 1300;

let state: PresenceState = {
  cursorVisible: false,
  cursorX: 0,
  cursorY: 0,
  caption: null,
  arrival: 0,
  sheens: [],
};
const listeners = new Set<() => void>();
let nextSheenId = 1;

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

function isOnScreen(element: Element): boolean {
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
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
   * Moves the cursor onto `target` with a caption, waits for it to land, and marks the target
   * so it glows. Resolves straight away when motion is reduced or there is no target.
   */
  async reach(target: Element | null, caption: string): Promise<void> {
    if (!target) {
      update({ caption });
      return;
    }
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = rectOf(target);
    update({
      cursorX: rect.left + rect.width / 2,
      cursorY: rect.top + rect.height / 2,
      caption,
    });
    if (!prefersReducedMotion()) await wait(TRAVEL_MS);
    update({ arrival: state.arrival + 1 });
    target.setAttribute("data-ai-touch", "");
    setTimeout(() => target.removeAttribute("data-ai-touch"), TOUCH_MS);
  },

  /** A light sweep across `target`, for settings the assistant just filled in. */
  shine(target: Element | null): void {
    if (!target) return;
    const sheen = { id: nextSheenId++, rect: rectOf(target) };
    update({ sheens: [...state.sheens, sheen] });
    setTimeout(
      () => update({ sheens: state.sheens.filter((s) => s.id !== sheen.id) }),
      SHEEN_MS,
    );
  },

  async rest(): Promise<void> {
    if (!prefersReducedMotion()) await wait(900);
    update({ cursorVisible: false, caption: null });
  },
};
