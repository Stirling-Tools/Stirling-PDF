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
    if (typeof stored.textColor === "string" && stored.textColor) {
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
    if (typeof stored.textBackgroundColor === "string") {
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
