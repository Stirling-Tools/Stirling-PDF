import type { Capabilities, RunSettings } from "../types";

export interface Availability {
  available: boolean;
  reason?: string;
}

export function modeAvailability(caps: Capabilities | null, capsError: string | null, mode: string): Availability {
  if (mode === "fast") return { available: true };
  if (!caps) return { available: false, reason: capsError ? `Gateway not reachable: ${capsError}` : "Checking the engine..." };
  const m = caps.modes.find((x) => x.id === mode);
  if (!m) return { available: false, reason: "Not offered by this deployment" };
  return m.available ? { available: true } : { available: false, reason: m.reason ?? "Unavailable" };
}

// Browser fast mode needs nothing from the server.
export function runAvailability(caps: Capabilities | null, capsError: string | null, s: RunSettings): Availability {
  if (s.mode === "fast" && s.runtime === "browser") return { available: true };
  if (s.mode === "fast" && !caps && capsError) return { available: false, reason: `Gateway not reachable: ${capsError}` };
  return modeAvailability(caps, capsError, s.mode);
}
