const accent = "var(--c-primary)";
const danger = "var(--c-danger-solid)";
const neutral = "var(--c-neutral-solid)";
const paper = "var(--c-document-bg)";

/** `color` at `percent` strength over transparent, or over `base` when one is given. */
export function tint(color: string, percent: number, base = "transparent") {
  return `color-mix(in srgb, ${color} ${percent}%, ${base})`;
}

/**
 * Colours for everything drawn on the PDF page, deliberately not per field type:
 * neutral = existing, accent = selected or new, danger = delete or invalid. The
 * page stays white in both themes, so everything but the accent uses the
 * scheme-independent tokens; the accent follows the user's chosen colour.
 */
export const FORM_COLORS = {
  accent,
  accentFill: tint(accent, 10),
  onAccent: "var(--c-text-on-primary)",
  neutralBorder: tint(neutral, 55),
  neutralFill: tint(neutral, 5),
  neutralChip: neutral,
  danger,
  dangerFill: tint(danger, 8),
  onDanger: "var(--c-text-on-danger)",
  /** The page's own white and ink, for controls drawn over it. */
  paper,
  ink: "var(--c-text-on-light)",
  /** Alignment guides (thin lines, shown only while dragging). */
  guide: accent,
} as const;
