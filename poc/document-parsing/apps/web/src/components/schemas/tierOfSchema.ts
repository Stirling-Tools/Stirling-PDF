import type { EngineSchema } from "../../lib/schemaMaps";
import { TIERS } from "../../lib/tiers";
import { REFERENCE_TIER } from "../topbar/TierBadge";

export function tierOfSchema(e: EngineSchema) {
  return TIERS.find((t) => t.id === e.tier) ?? REFERENCE_TIER;
}
