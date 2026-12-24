import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import type { AnnotationStyle } from "@editor/tools/annotate/rememberedAnnotationStyle";
import {
  TOOL_CONTROLS,
  toolWidth,
} from "@editor/tools/annotate/annotationToolControls";

const STROKE = "M18 34c14-26 26-22 30-8s14 14 22-4 16-12 32-6";
const SQUIGGLE = `M38 33${"l4-3l4 3".repeat(6)}`;

interface AnnotationStyleSampleProps {
  tool: AnnotationToolId;
  style: AnnotationStyle;
}

function SampleMark({ tool, style }: AnnotationStyleSampleProps) {
  const width = TOOL_CONTROLS[tool]?.width;
  const shape = {
    stroke: style.shapeStrokeColor,
    strokeWidth: width ? toolWidth(width, style) : 2,
    fill: "none",
    opacity: style.shapeStrokeOpacity / 100,
    strokeLinejoin: "round" as const,
  };
  const closed = {
    ...shape,
    fill: style.shapeFillColor || "none",
    opacity: style.shapeOpacity / 100,
  };
  const word = (
    <text x="62" y="31" fontSize="20" textAnchor="middle" fill="currentColor">
      Abc
    </text>
  );

  switch (tool) {
    case "highlight":
      return (
        <>
          {word}
          <rect
            x="38"
            y="12"
            width="48"
            height="24"
            fill={style.highlightColor}
            opacity={style.highlightOpacity / 100}
            style={{ mixBlendMode: "multiply" }}
          />
        </>
      );
    case "underline":
    case "strikeout":
      return (
        <>
          {word}
          <path
            d={tool === "underline" ? "M38 35H86" : "M38 25H86"}
            stroke={
              tool === "underline" ? style.underlineColor : style.strikeoutColor
            }
            strokeWidth="2"
            opacity={
              (tool === "underline"
                ? style.underlineOpacity
                : style.strikeoutOpacity) / 100
            }
          />
        </>
      );
    case "squiggly":
      return (
        <>
          {word}
          <path
            d={SQUIGGLE}
            transform="translate(0 4)"
            fill="none"
            stroke={style.squigglyColor}
            strokeWidth="1.5"
            opacity={style.squigglyOpacity / 100}
          />
        </>
      );
    case "ink":
    case "inkHighlighter":
      return (
        <path
          d={STROKE}
          fill="none"
          stroke={tool === "ink" ? style.inkColor : style.highlightColor}
          strokeWidth={
            tool === "ink" ? style.inkWidth : style.freehandHighlighterWidth
          }
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={tool === "ink" ? 1 : style.highlightOpacity / 100}
        />
      );
    case "square":
      return <rect x="36" y="9" width="52" height="30" {...closed} />;
    case "circle":
      return <ellipse cx="62" cy="24" rx="27" ry="15" {...closed} />;
    case "polygon":
      return <path d="M62 8L88 39H36Z" {...closed} />;
    case "line":
      return <path d="M34 36L90 12" {...shape} />;
    case "polyline":
      return <path d="M32 34L50 14L70 34L92 14" {...shape} />;
    case "lineArrow":
      return (
        <>
          <path d="M34 36L80 16" {...shape} />
          <path
            d="M92 11L81 22L76 11Z"
            fill={style.shapeStrokeColor}
            opacity={shape.opacity}
          />
        </>
      );
    case "text": {
      const anchor = { left: "start", center: "middle", right: "end" } as const;
      return (
        <>
          <rect
            x="14"
            y="4"
            width="96"
            height="40"
            fill={style.textBackgroundColor || "none"}
          />
          <text
            x={{ left: 20, center: 62, right: 104 }[style.textAlignment]}
            y={24 + style.textSize * 0.35}
            fontSize={style.textSize}
            fill={style.textColor}
            textAnchor={anchor[style.textAlignment]}
          >
            Abc
          </text>
        </>
      );
    }
    case "note":
      return (
        <path
          d="M76 10H48V38H70L76 32ZM70 38V32H76"
          fill={style.noteBackgroundColor || "none"}
          stroke="currentColor"
          strokeLinejoin="round"
        />
      );
    default:
      return null;
  }
}

/** What a mark drawn with this style looks like, on white as on the page. */
export function AnnotationStyleSample(props: AnnotationStyleSampleProps) {
  return (
    // icon-lint-allow: runtime-generated-svg -- drawn from the picked colour, width and opacity
    <svg viewBox="0 0 124 48" aria-hidden="true">
      <SampleMark {...props} />
    </svg>
  );
}
