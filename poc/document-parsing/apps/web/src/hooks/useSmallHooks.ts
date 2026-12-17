import { useEffect, useRef, useState, type RefObject } from "react";

export function useElapsed(startedAt: number | null): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (startedAt === null) return;
    const t = setInterval(() => setNow(performance.now()), 100);
    return () => clearInterval(t);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, now - startedAt);
}

export function useWidth<T extends HTMLElement>(ref: RefObject<T | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

// True once the element comes near the scroll viewport; stays true after.
export function useSeen<T extends HTMLElement>(ref: RefObject<T | null>, margin = "800px"): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen, margin]);
  return seen;
}

export function useClickOutside<T extends HTMLElement>(open: boolean, onClose: () => void): RefObject<T> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return ref;
}

// Mirrors scroll position between two panes by fraction, so pages line up.
export function useSyncedScroll(a: HTMLElement | null, b: HTMLElement | null, enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !a || !b) return;
    let lock: HTMLElement | null = null;
    const mirror = (from: HTMLElement, to: HTMLElement) => () => {
      if (lock && lock !== from) return;
      lock = from;
      const max = from.scrollHeight - from.clientHeight;
      to.scrollTop = max > 0 ? (from.scrollTop / max) * (to.scrollHeight - to.clientHeight) : 0;
      requestAnimationFrame(() => (lock = null));
    };
    const fa = mirror(a, b);
    const fb = mirror(b, a);
    a.addEventListener("scroll", fa, { passive: true });
    b.addEventListener("scroll", fb, { passive: true });
    return () => {
      a.removeEventListener("scroll", fa);
      b.removeEventListener("scroll", fb);
    };
  }, [a, b, enabled]);
}
