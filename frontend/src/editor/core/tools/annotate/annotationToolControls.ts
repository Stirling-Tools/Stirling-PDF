import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import type { AnnotationStyle } from "@editor/tools/annotate/rememberedAnnotationStyle";

export type ColorName =
  | "black"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink";

type Palette = Partial<Record<ColorName, string>>;
type KeysOf<T> = {
  [K in keyof AnnotationStyle]: AnnotationStyle[K] extends T ? K : never;
}[keyof AnnotationStyle];

export type ColorRole = "color" | "stroke" | "fill" | "text" | "background";

export interface ColorControl {
  key: Exclude<KeysOf<string>, "textAlignment">;
  role: ColorRole;
  palette: Palette;
  /** The stored value that draws no colour, where the tool allows none. */
  none?: "" | "transparent";
}

/** The style settings one Annotate tool offers. */
export interface ToolControls {
  colors: ColorControl[];
  /** A stored width below `min` is drawn at `min`. */
  width?: { key: KeysOf<number>; choices: number[]; min?: number };
  textSizes?: number[];
  alignment?: boolean;
  /** Written together; the first is the one shown. */
  opacity?: KeysOf<number>[];
}

const INK: Palette = {
  black: "#000000",
  red: "#cc0000", // theme-allow-color drawn into the PDF
  orange: "#cc6600", // theme-allow-color drawn into the PDF
  green: "#009900", // theme-allow-color drawn into the PDF
  blue: "#0066cc", // theme-allow-color drawn into the PDF
  purple: "#6600cc", // theme-allow-color drawn into the PDF
};
const PASTEL: Palette = {
  yellow: "#ffd54f", // theme-allow-color drawn into the PDF
  orange: "#ffb74d", // theme-allow-color drawn into the PDF
  pink: "#f48fb1", // theme-allow-color drawn into the PDF
  green: "#aed581", // theme-allow-color drawn into the PDF
  blue: "#4fc3f7", // theme-allow-color drawn into the PDF
};

const highlightColor: ColorControl = {
  key: "highlightColor",
  role: "color",
  palette: { ...PASTEL, purple: "#ce93d8" }, // theme-allow-color drawn into the PDF
};
const shapeStroke: ColorControl = {
  key: "shapeStrokeColor",
  role: "stroke",
  palette: INK,
};

const closedShape: ToolControls = {
  colors: [
    shapeStroke,
    {
      key: "shapeFillColor",
      role: "fill",
      palette: PASTEL,
      none: "transparent",
    },
  ],
  width: { key: "shapeThickness", choices: [0, 1, 2, 4, 8] },
  opacity: ["shapeOpacity", "shapeStrokeOpacity", "shapeFillOpacity"],
};
const openShape: ToolControls = {
  colors: [{ ...shapeStroke, role: "color" }],
  width: { key: "shapeThickness", choices: [1, 2, 4, 8, 12], min: 1 },
  opacity: ["shapeStrokeOpacity", "shapeOpacity", "shapeFillOpacity"],
};

/**
 * Tools missing here have no style to set: comment tools draw in the plugin's
 * fixed style. Each palette holds its tool's default colour.
 */
export const TOOL_CONTROLS: Partial<Record<AnnotationToolId, ToolControls>> = {
  highlight: { colors: [highlightColor], opacity: ["highlightOpacity"] },
  underline: {
    colors: [
      {
        key: "underlineColor",
        role: "color",
        palette: { ...INK, orange: "#ffb300" }, // theme-allow-color drawn into the PDF
      },
    ],
    opacity: ["underlineOpacity"],
  },
  strikeout: {
    colors: [
      {
        key: "strikeoutColor",
        role: "color",
        palette: { ...INK, red: "#e53935" }, // theme-allow-color drawn into the PDF
      },
    ],
    opacity: ["strikeoutOpacity"],
  },
  squiggly: {
    colors: [
      {
        key: "squigglyColor",
        role: "color",
        palette: {
          black: INK.black,
          red: INK.red,
          orange: INK.orange,
          teal: "#00acc1", // theme-allow-color drawn into the PDF
          blue: INK.blue,
          purple: INK.purple,
        },
      },
    ],
    opacity: ["squigglyOpacity"],
  },
  ink: {
    colors: [
      { key: "inkColor", role: "color", palette: { ...INK, black: "#1f2933" } }, // theme-allow-color drawn into the PDF
    ],
    width: { key: "inkWidth", choices: [1, 2, 4, 8, 12] },
  },
  inkHighlighter: {
    colors: [highlightColor],
    width: { key: "freehandHighlighterWidth", choices: [3, 6, 10, 15, 20] },
    opacity: ["highlightOpacity"],
  },
  square: closedShape,
  circle: closedShape,
  polygon: closedShape,
  line: openShape,
  polyline: openShape,
  // An arrowhead is drawn at a multiple of the line width, so arrows keep a fixed width.
  lineArrow: { colors: openShape.colors, opacity: openShape.opacity },
  text: {
    colors: [
      { key: "textColor", role: "text", palette: { ...INK, black: "#111111" } }, // theme-allow-color drawn into the PDF
      {
        key: "textBackgroundColor",
        role: "background",
        palette: PASTEL,
        none: "",
      },
    ],
    textSizes: [10, 12, 14, 18, 24, 32],
    alignment: true,
  },
  note: {
    colors: [
      {
        key: "noteBackgroundColor",
        role: "background",
        palette: PASTEL,
        none: "",
      },
    ],
  },
};

/** The width a tool draws with: shapes share one width, and only closed ones can have none. */
export const toolWidth = (
  width: NonNullable<ToolControls["width"]>,
  style: AnnotationStyle,
): number => Math.max(width.min ?? 0, style[width.key]);

/** The choices with the current value among them, so a size copied from an annotation still shows. */
export const withCurrent = (choices: number[], current: number): number[] =>
  choices.includes(current)
    ? choices
    : [...choices, current].sort((a, b) => a - b);
