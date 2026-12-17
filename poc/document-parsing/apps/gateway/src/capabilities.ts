export const ALL_MODES = ["fast", "layout", "order", "tables", "ocr", "forms", "vision", "docling", "auto"] as const;

export interface ModeCapability {
  id: string;
  available: boolean;
  reason?: string;
  runtimes: string[];
  [key: string]: unknown;
}

export interface ModelInfo {
  id: string;
  licence?: string;
  sizeMb?: number;
  [key: string]: unknown;
}

export interface FeatureCapability {
  available: boolean;
  reason?: string;
  [key: string]: unknown;
}

export const FEATURES = ["searchable", "redact", "fill", "trust", "llm"] as const;

export interface Capabilities {
  modes: ModeCapability[];
  models: ModelInfo[];
  features: Record<string, FeatureCapability>;
  engine: { url: string; reachable: boolean; error?: string };
}

interface EngineCaps {
  modes?: ModeCapability[];
  models?: ModelInfo[];
  features?: Record<string, FeatureCapability>;
}

export async function fetchEngineCaps(engineUrl: string, timeoutMs: number): Promise<EngineCaps> {
  const res = await fetch(`${engineUrl}/capabilities`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`engine answered ${res.status}`);
  return (await res.json()) as EngineCaps;
}

function engineMode(id: string, caps: EngineCaps | null, downReason: string): ModeCapability {
  const found = caps?.modes?.find((m) => m?.id === id);
  if (!caps) return { id, available: false, reason: downReason, runtimes: ["server"] };
  if (!found) return { id, available: false, reason: "The model engine does not offer this mode", runtimes: ["server"] };
  return { ...found, id, available: Boolean(found.available), runtimes: found.runtimes ?? ["server"] };
}

function engineFeatures(caps: EngineCaps | null, downReason: string): Record<string, FeatureCapability> {
  const out: Record<string, FeatureCapability> = {};
  for (const id of FEATURES) {
    const f = caps?.features?.[id];
    if (!caps) out[id] = { available: false, reason: downReason };
    else if (!f) out[id] = { available: false, reason: "The model engine does not offer this feature" };
    else out[id] = { ...f, available: Boolean(f.available) };
  }
  return out;
}

export function mergeCapabilities(engineUrl: string, caps: EngineCaps | null, error?: string): Capabilities {
  const downReason = `Model engine not reachable at ${engineUrl}`;
  const fast: ModeCapability = { id: "fast", available: true, runtimes: ["browser", "server"] };
  const modes = ALL_MODES.map((id) => (id === "fast" ? fast : engineMode(id, caps, downReason)));
  return {
    modes,
    models: Array.isArray(caps?.models) ? caps.models : [],
    features: engineFeatures(caps, downReason),
    engine: { url: engineUrl, reachable: caps !== null, ...(error ? { error } : {}) },
  };
}

export async function loadCapabilities(engineUrl: string, timeoutMs: number): Promise<Capabilities> {
  try {
    return mergeCapabilities(engineUrl, await fetchEngineCaps(engineUrl, timeoutMs));
  } catch (err) {
    return mergeCapabilities(engineUrl, null, err instanceof Error ? err.message : String(err));
  }
}
