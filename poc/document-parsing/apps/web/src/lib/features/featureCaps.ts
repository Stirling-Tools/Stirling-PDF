import type { Capabilities, FeatureCapability } from "../../types";

// Engine features the gateway reported; a gateway or engine that is down reads as unavailable.
export function featureCap(caps: Capabilities | null, id: string, capsError?: string | null): FeatureCapability {
  const f = caps?.features?.[id];
  if (f) return f;
  return { available: false, reason: capsError ?? (caps ? "this gateway does not report engine features" : "capabilities not loaded yet") };
}
