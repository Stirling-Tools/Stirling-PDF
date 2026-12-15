export type TextAlignment = "left" | "center" | "right";

/** Every style the Annotate tool draws with, for each tool that has one. */
export interface AnnotationStyle {
  inkColor: string;
  inkWidth: number;
  highlightColor: string;
  highlightOpacity: number;
  freehandHighlighterWidth: number;
  underlineColor: string;
  underlineOpacity: number;
  strikeoutColor: string;
  strikeoutOpacity: number;
  squigglyColor: string;
  squigglyOpacity: number;
  textColor: string;
  textSize: number;
  textAlignment: TextAlignment;
  textBackgroundColor: string;
  noteBackgroundColor: string;
  shapeStrokeColor: string;
  shapeFillColor: string;
  shapeOpacity: number;
  shapeStrokeOpacity: number;
  shapeFillOpacity: number;
  shapeThickness: number;
}

export const DEFAULT_ANNOTATION_STYLE: AnnotationStyle = {
  inkColor: "#1f2933",
  inkWidth: 2,
  highlightColor: "#ffd54f",
  highlightOpacity: 60,
  freehandHighlighterWidth: 6,
  underlineColor: "#ffb300",
  underlineOpacity: 100,
  strikeoutColor: "#e53935",
  strikeoutOpacity: 100,
  squigglyColor: "#00acc1",
  squigglyOpacity: 100,
  textColor: "#111111",
  textSize: 14,
  textAlignment: "left",
  textBackgroundColor: "",
  noteBackgroundColor: "#ffd54f",
  shapeStrokeColor: "#000000",
  shapeFillColor: "transparent",
  shapeOpacity: 100,
  shapeStrokeOpacity: 100,
  shapeFillOpacity: 100,
  shapeThickness: 8,
};

/** The font sizes the Annotate tool draws with, in points. */
export const TEXT_SIZE_RANGE = { min: 8, max: 32 } as const;

export const clampTextSize = (size: number): number =>
  Math.min(TEXT_SIZE_RANGE.max, Math.max(TEXT_SIZE_RANGE.min, size));

const STORAGE_KEY = "stirling.annotate.style";
// The colour picker and the annotation plugin both use hex colours.
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ALIGNMENTS: readonly unknown[] = ["left", "center", "right"];

const isColor = (value: unknown) =>
  typeof value === "string" && HEX_COLOR.test(value);
// A background or fill may be left empty: "" and "transparent" both draw none.
const isColorOrNone = (value: unknown) =>
  value === "" || value === "transparent" || isColor(value);
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isSize = (value: unknown) => isNumber(value) && value > 0;
const isTextSize = (value: unknown) =>
  isNumber(value) &&
  value >= TEXT_SIZE_RANGE.min &&
  value <= TEXT_SIZE_RANGE.max;
// A shape's border is switched off by setting its width to 0.
const isBorderWidth = (value: unknown) => isNumber(value) && value >= 0;
const isOpacity = (value: unknown) =>
  isNumber(value) && value >= 0 && value <= 100;

const VALID: { [K in keyof AnnotationStyle]: (value: unknown) => boolean } = {
  inkColor: isColor,
  inkWidth: isSize,
  highlightColor: isColor,
  highlightOpacity: isOpacity,
  freehandHighlighterWidth: isSize,
  underlineColor: isColor,
  underlineOpacity: isOpacity,
  strikeoutColor: isColor,
  strikeoutOpacity: isOpacity,
  squigglyColor: isColor,
  squigglyOpacity: isOpacity,
  textColor: isColor,
  textSize: isTextSize,
  textAlignment: (value) => ALIGNMENTS.includes(value),
  textBackgroundColor: isColorOrNone,
  noteBackgroundColor: isColorOrNone,
  shapeStrokeColor: isColor,
  shapeFillColor: isColorOrNone,
  shapeOpacity: isOpacity,
  shapeStrokeOpacity: isOpacity,
  shapeFillOpacity: isOpacity,
  shapeThickness: isBorderWidth,
};

/**
 * The styles last used in the Annotate tool, so the next annotation starts
 * from them after a reload. Fields that are missing or malformed fall back to
 * the defaults one by one.
 */
export function readAnnotationStyle(): AnnotationStyle {
  const style: AnnotationStyle = { ...DEFAULT_ANNOTATION_STYLE };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return style;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return style;
    }
    const stored = parsed as Record<string, unknown>;
    for (const key of Object.keys(VALID) as (keyof AnnotationStyle)[]) {
      if (VALID[key](stored[key])) {
        Object.assign(style, { [key]: stored[key] });
      }
    }
    return style;
  } catch {
    return style;
  }
}

export function rememberAnnotationStyle(style: AnnotationStyle): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(style));
  } catch {
    // Storage full or blocked: the style lasts until the tab closes.
  }
}
