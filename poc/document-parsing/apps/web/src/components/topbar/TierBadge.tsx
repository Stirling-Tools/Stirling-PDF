interface TierLike {
  id: string;
  label: string;
  weight?: string;
}

export const REFERENCE_TIER: TierLike = { id: "reference", label: "Reference", weight: "mapped from source, not run here" };

export function TierBadge({ tier, title }: { tier: TierLike; title?: string }) {
  return (
    <span className={`tier-badge tier-${tier.id}`} title={title ?? (tier.weight ? `${tier.label}: ${tier.weight}` : tier.label)}>
      {tier.label}
    </span>
  );
}
