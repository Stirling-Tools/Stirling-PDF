export type TextAlignment = "left" | "center" | "right";

export interface TextAnnotationStyle {
  textColor: string;
  textSize: number;
  textAlignment: TextAlignment;
  textBackgroundColor: string;
}

export const DEFAULT_TEXT_ANNOTATION_STYLE: TextAnnotationStyle = {
  textColor: "#111111",
  textSize: 14,
  textAlignment: "left",
  textBackgroundColor: "",
};

const STORAGE_KEY = "stirling.annotate.textStyle";
const ALIGNMENTS: TextAlignment[] = ["left", "center", "right"];
// The colour picker and the annotation plugin both use hex colours.
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

/**
 * The text-box style last used in the Annotate tool, so the next text box
 * starts from it after a reload. Fields that are missing or malformed fall
 * back to the defaults one by one.
 */
export function readTextAnnotationStyle(): TextAnnotationStyle {
  const style = { ...DEFAULT_TEXT_ANNOTATION_STYLE };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return style;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return style;
    }
    const stored = parsed as Record<string, unknown>;
    if (isHexColor(stored.textColor)) {
      style.textColor = stored.textColor;
    }
    if (
      typeof stored.textSize === "number" &&
      Number.isFinite(stored.textSize) &&
      stored.textSize > 0
    ) {
      style.textSize = stored.textSize;
    }
    if (ALIGNMENTS.includes(stored.textAlignment as TextAlignment)) {
      style.textAlignment = stored.textAlignment as TextAlignment;
    }
    if (
      stored.textBackgroundColor === "" ||
      isHexColor(stored.textBackgroundColor)
    ) {
      style.textBackgroundColor = stored.textBackgroundColor;
    }
    return style;
  } catch {
    return style;
  }
}

export function rememberTextAnnotationStyle(style: TextAnnotationStyle): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(style));
  } catch {
    // Storage full or blocked: the style lasts until the tab closes.
  }
}
