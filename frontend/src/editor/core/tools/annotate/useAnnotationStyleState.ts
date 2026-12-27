import { useCallback, useEffect, useMemo, useState } from "react";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import {
  readAnnotationStyle,
  rememberAnnotationStyle,
  type AnnotationStyle,
  type TextAlignment,
} from "@editor/tools/annotate/rememberedAnnotationStyle";

type Size = { width: number; height: number };

export type BuildToolOptionsExtras = {
  includeMetadata?: boolean;
  stampImageData?: string;
  stampImageSize?: Size | null;
};

type StyleActions = {
  [K in keyof AnnotationStyle as `set${Capitalize<K>}`]: (
    value: AnnotationStyle[K],
  ) => void;
};

export type BuildToolOptionsFn = (
  toolId: AnnotationToolId,
  extras?: BuildToolOptionsExtras,
) => Record<string, unknown>;

export interface AnnotationStyleStateReturn {
  styleState: AnnotationStyle;
  styleActions: StyleActions;
  applyStyle: (patch: Partial<AnnotationStyle>) => void;
  buildToolOptions: BuildToolOptionsFn;
}

const ARROW_LINE_WIDTH = 3;
// Lines share the shape width, which is 0 while a shape's border is off.
const MIN_LINE_WIDTH = 1;

export const useAnnotationStyleState = (
  cssToPdfSize?: (size: Size) => Size,
): AnnotationStyleStateReturn => {
  const [stored] = useState(readAnnotationStyle);
  const [inkColor, setInkColor] = useState(stored.inkColor);
  const [inkWidth, setInkWidth] = useState(stored.inkWidth);
  const [highlightColor, setHighlightColor] = useState(stored.highlightColor);
  const [highlightOpacity, setHighlightOpacity] = useState(
    stored.highlightOpacity,
  );
  const [freehandHighlighterWidth, setFreehandHighlighterWidth] = useState(
    stored.freehandHighlighterWidth,
  );
  const [underlineColor, setUnderlineColor] = useState(stored.underlineColor);
  const [underlineOpacity, setUnderlineOpacity] = useState(
    stored.underlineOpacity,
  );
  const [strikeoutColor, setStrikeoutColor] = useState(stored.strikeoutColor);
  const [strikeoutOpacity, setStrikeoutOpacity] = useState(
    stored.strikeoutOpacity,
  );
  const [squigglyColor, setSquigglyColor] = useState(stored.squigglyColor);
  const [squigglyOpacity, setSquigglyOpacity] = useState(
    stored.squigglyOpacity,
  );
  const [textColor, setTextColor] = useState(stored.textColor);
  const [textSize, setTextSize] = useState(stored.textSize);
  const [textAlignment, setTextAlignment] = useState<TextAlignment>(
    stored.textAlignment,
  );
  const [textBackgroundColor, setTextBackgroundColor] = useState(
    stored.textBackgroundColor,
  );
  const [noteBackgroundColor, setNoteBackgroundColor] = useState(
    stored.noteBackgroundColor,
  );
  const [shapeStrokeColor, setShapeStrokeColor] = useState(
    stored.shapeStrokeColor,
  );
  const [shapeFillColor, setShapeFillColor] = useState(stored.shapeFillColor);
  const [shapeOpacity, setShapeOpacity] = useState(stored.shapeOpacity);
  const [shapeStrokeOpacity, setShapeStrokeOpacity] = useState(
    stored.shapeStrokeOpacity,
  );
  const [shapeFillOpacity, setShapeFillOpacity] = useState(
    stored.shapeFillOpacity,
  );
  const [shapeThickness, setShapeThickness] = useState(stored.shapeThickness);

  const buildToolOptions = useCallback<BuildToolOptionsFn>(
    (toolId, extras) => {
      const includeMetadata = extras?.includeMetadata ?? true;
      const metadata = includeMetadata
        ? {
            customData: {
              toolId,
              annotationToolId: toolId,
              source: "annotate",
              author: "User",
              createdAt: new Date().toISOString(),
              modifiedAt: new Date().toISOString(),
            },
          }
        : {};

      switch (toolId) {
        case "ink":
          return { color: inkColor, thickness: inkWidth, ...metadata };
        case "inkHighlighter":
          return {
            color: highlightColor,
            opacity: highlightOpacity / 100,
            thickness: freehandHighlighterWidth,
            ...metadata,
          };
        case "highlight":
          return {
            color: highlightColor,
            opacity: highlightOpacity / 100,
            ...metadata,
          };
        case "underline":
          return {
            color: underlineColor,
            opacity: underlineOpacity / 100,
            ...metadata,
          };
        case "strikeout":
          return {
            color: strikeoutColor,
            opacity: strikeoutOpacity / 100,
            ...metadata,
          };
        case "squiggly":
          return {
            color: squigglyColor,
            opacity: squigglyOpacity / 100,
            ...metadata,
          };
        case "text": {
          const textAlignNumber =
            textAlignment === "left" ? 0 : textAlignment === "center" ? 1 : 2;
          return {
            color: textColor,
            textColor: textColor,
            fontSize: textSize,
            textAlign: textAlignNumber,
            // Explicit, because the plugin keeps the last fill when none is sent.
            fillColor: textBackgroundColor || "transparent",
            ...metadata,
          };
        }
        case "note": {
          const noteFillColor = noteBackgroundColor || "transparent";
          return {
            color: textColor,
            fillColor: noteFillColor,
            opacity: 1,
            ...metadata,
          };
        }
        case "square":
        case "circle":
        case "polygon":
          return {
            color: shapeFillColor,
            strokeColor: shapeStrokeColor,
            opacity: shapeOpacity / 100,
            strokeOpacity: shapeStrokeOpacity / 100,
            fillOpacity: shapeFillOpacity / 100,
            borderWidth: shapeThickness,
            ...metadata,
          };
        case "line":
        case "polyline":
        case "lineArrow":
          return {
            color: shapeStrokeColor,
            strokeColor: shapeStrokeColor,
            opacity: shapeStrokeOpacity / 100,
            // The arrowhead is drawn at 9x the line width, so the shape
            // thickness makes it oversized.
            borderWidth:
              toolId === "lineArrow"
                ? ARROW_LINE_WIDTH
                : Math.max(MIN_LINE_WIDTH, shapeThickness),
            ...metadata,
          };
        case "stamp": {
          const pdfSize =
            extras?.stampImageSize && cssToPdfSize
              ? cssToPdfSize(extras.stampImageSize)
              : undefined;
          return {
            imageSrc: extras?.stampImageData,
            ...(pdfSize ? { imageSize: pdfSize } : {}),
            ...metadata,
          };
        }
        default:
          return { ...metadata };
      }
    },
    [
      cssToPdfSize,
      freehandHighlighterWidth,
      highlightColor,
      highlightOpacity,
      inkColor,
      inkWidth,
      noteBackgroundColor,
      shapeFillColor,
      shapeFillOpacity,
      shapeOpacity,
      shapeStrokeColor,
      shapeStrokeOpacity,
      shapeThickness,
      squigglyColor,
      squigglyOpacity,
      strikeoutColor,
      strikeoutOpacity,
      textAlignment,
      textBackgroundColor,
      textColor,
      textSize,
      underlineColor,
      underlineOpacity,
    ],
  );

  const styleState: AnnotationStyle = useMemo(
    () => ({
      inkColor,
      inkWidth,
      highlightColor,
      highlightOpacity,
      freehandHighlighterWidth,
      underlineColor,
      underlineOpacity,
      strikeoutColor,
      strikeoutOpacity,
      squigglyColor,
      squigglyOpacity,
      textColor,
      textSize,
      textAlignment,
      textBackgroundColor,
      noteBackgroundColor,
      shapeStrokeColor,
      shapeFillColor,
      shapeOpacity,
      shapeStrokeOpacity,
      shapeFillOpacity,
      shapeThickness,
    }),
    [
      freehandHighlighterWidth,
      highlightColor,
      highlightOpacity,
      inkColor,
      inkWidth,
      noteBackgroundColor,
      shapeFillColor,
      shapeFillOpacity,
      shapeOpacity,
      shapeStrokeColor,
      shapeStrokeOpacity,
      shapeThickness,
      squigglyColor,
      squigglyOpacity,
      strikeoutColor,
      strikeoutOpacity,
      textAlignment,
      textBackgroundColor,
      textColor,
      textSize,
      underlineColor,
      underlineOpacity,
    ],
  );

  useEffect(() => {
    rememberAnnotationStyle(styleState);
  }, [styleState]);

  const styleActions: StyleActions = {
    setInkColor,
    setInkWidth,
    setHighlightColor,
    setHighlightOpacity,
    setFreehandHighlighterWidth,
    setUnderlineColor,
    setUnderlineOpacity,
    setStrikeoutColor,
    setStrikeoutOpacity,
    setSquigglyColor,
    setSquigglyOpacity,
    setTextColor,
    setTextSize,
    setTextAlignment,
    setTextBackgroundColor,
    setNoteBackgroundColor,
    setShapeStrokeColor,
    setShapeFillColor,
    setShapeOpacity,
    setShapeStrokeOpacity,
    setShapeFillOpacity,
    setShapeThickness,
  };

  const applyStyle = (patch: Partial<AnnotationStyle>) => {
    const setters = styleActions as Record<string, (value: never) => void>;
    for (const [key, value] of Object.entries(patch)) {
      setters[`set${key[0].toUpperCase()}${key.slice(1)}`](value as never);
    }
  };

  return {
    styleState,
    styleActions,
    applyStyle,
    buildToolOptions,
  };
};
