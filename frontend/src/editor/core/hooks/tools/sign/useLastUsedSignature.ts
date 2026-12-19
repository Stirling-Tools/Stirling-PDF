import { useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "stirling:sign:last-used-signature-id";

const listeners = new Set<() => void>();
let current: string | null = read();

function read(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The saved signature the user last signed with, shared by every signing tool so
 * each one offers it first. An id that no longer resolves is simply ignored.
 */
export function useLastUsedSignature() {
  const lastUsedId = useSyncExternalStore(subscribe, () => current);

  const markUsed = useCallback((id: string) => {
    if (id === current) return;
    current = id;
    try {
      window.localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // Private browsing can refuse storage; remembering is a convenience only.
    }
    listeners.forEach((listener) => listener());
  }, []);

  return { lastUsedId, markUsed };
}
