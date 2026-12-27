/**
 * Switch for Microsoft Purview protection. Its code is a separate chunk: until the server's
 * config turns it on, nothing here fetches it, reads a file or notifies anyone.
 */
export type PurviewModule = typeof import("@editor/services/purviewModule");

let enabled = false;
let loaded: PurviewModule | null = null;
let loading: Promise<PurviewModule> | null = null;
let revision = 0;
const listeners = new Set<() => void>();

export function notifyPurview(): void {
  revision++;
  for (const listener of listeners) listener();
}

export function subscribePurview(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const purviewRevision = (): number => revision;

/** Stays on until reload: turning it off would drop the guards on documents already open. */
export function enablePurview(): void {
  if (enabled) return;
  enabled = true;
  notifyPurview();
  loadPurview().catch((error) =>
    console.error("[Purview] Failed to load protection support:", error),
  );
}

export const purviewEnabled = (): boolean => enabled;

/** The Purview code once it is on and loaded; null means behave as if it did not exist. */
export const purview = (): PurviewModule | null => loaded;

/** Null when off. Rejects when the chunk cannot load, so guards refuse rather than skip. */
export async function loadPurview(): Promise<PurviewModule | null> {
  if (!enabled) return null;
  if (loaded) return loaded;
  loading ??= import("@editor/services/purviewModule").then(
    (module) => {
      loaded = module;
      loading = null;
      notifyPurview();
      return module;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Test seam: back to a server that never mentioned Purview. */
export function resetPurview(): void {
  enabled = false;
  loaded = null;
  loading = null;
}
