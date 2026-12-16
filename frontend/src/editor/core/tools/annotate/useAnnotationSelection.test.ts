// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AnnotationAPI,
  AnnotationObject,
  AnnotationSelection,
  AnnotationToolId,
} from "@editor/components/viewer/viewerTypes";
import { useAnnotationSelection } from "@editor/tools/annotate/useAnnotationSelection";
import { useAnnotationStyleState } from "@editor/tools/annotate/useAnnotationStyleState";
import { DEFAULT_ANNOTATION_STYLE } from "@editor/tools/annotate/rememberedAnnotationStyle";

const deriveTool = (
  annotation: AnnotationSelection | null | undefined,
): AnnotationToolId | undefined => {
  const toolId = annotation?.customData?.annotationToolId;
  if (toolId) return toolId as AnnotationToolId;
  if (annotation?.type === 3) return "text";
  if (annotation?.type === 4) return "line";
  return undefined;
};

// What the annotation plugin commits for a text box: the registered tool
// defaults (`textColor`, `interiorColor`) with the panel's style merged over
// them, so the picked colour lands in `fontColor` and the background in `color`.
const createdTextBox = (
  style: Partial<AnnotationObject>,
): AnnotationObject => ({
  id: "text-1",
  pageIndex: 0,
  type: 3,
  textColor: "#111111",
  interiorColor: "#fffef7",
  fontFamily: "Helvetica",
  contents: "Text",
  customData: { annotationToolId: "text" },
  ...style,
});

const renderAnnotate = () =>
  renderHook(() => {
    const style = useAnnotationStyleState();
    const selection = useAnnotationSelection({
      annotationApiRef: { current: null as AnnotationAPI | null },
      deriveToolFromAnnotation: deriveTool,
      activeToolRef: { current: "select" },
      setActiveTool: vi.fn(),
      setSelectedTextDraft: vi.fn(),
      setSelectedFontSize: vi.fn(),
      ...style.styleActions,
    });
    return { style, selection };
  });

describe("useAnnotationSelection copying a style into the panel", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("keeps the picked text colour and background when a text box is created", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.style.styleActions.setTextColor("#e53935");
      result.current.style.styleActions.setTextBackgroundColor("#ffd54f");
    });

    act(() => {
      result.current.selection.applySelectionFromAnnotation(
        createdTextBox({
          fontColor: "#e53935",
          color: "#ffd54f",
          fontSize: 14,
        }),
      );
    });

    expect(result.current.style.styleState).toMatchObject({
      textColor: "#e53935",
      textBackgroundColor: "#ffd54f",
    });
  });

  it("reads a text box with a transparent background as having none", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.selection.applySelectionFromAnnotation(
        createdTextBox({ fontColor: "#1e88e5", color: "transparent" }),
      );
    });

    expect(result.current.style.styleState).toMatchObject({
      textColor: "#1e88e5",
      textBackgroundColor: "",
    });
  });

  it("keeps the picked note background when a note is created", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.style.styleActions.setNoteBackgroundColor("#00acc1");
    });

    act(() => {
      result.current.selection.applySelectionFromAnnotation(
        createdTextBox({
          textColor: "#1b1b1b",
          fontColor: DEFAULT_ANNOTATION_STYLE.textColor,
          color: "#00acc1",
          customData: { annotationToolId: "note" },
        }),
      );
    });

    expect(result.current.style.styleState).toMatchObject({
      noteBackgroundColor: "#00acc1",
      textColor: DEFAULT_ANNOTATION_STYLE.textColor,
    });
  });

  it("clamps a copied font size to the range the slider offers", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.selection.applySelectionFromAnnotation(
        createdTextBox({ fontColor: "#111111", fontSize: 72 }),
      );
    });

    expect(result.current.style.styleState.textSize).toBe(32);
  });

  it("does not take an arrow's fixed width as the shape width", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.style.styleActions.setShapeThickness(6);
    });

    act(() => {
      result.current.selection.applySelectionFromAnnotation({
        id: "arrow-1",
        type: 4,
        strokeColor: "#1e88e5",
        borderWidth: 3,
        customData: { annotationToolId: "lineArrow" },
      });
    });

    expect(result.current.style.styleState).toMatchObject({
      shapeThickness: 6,
      shapeStrokeColor: "#1e88e5",
    });
  });

  it("takes a plain line's width as the shape width", () => {
    const { result } = renderAnnotate();
    act(() => {
      result.current.selection.applySelectionFromAnnotation({
        id: "line-1",
        type: 4,
        strokeColor: "#1e88e5",
        borderWidth: 5,
      });
    });

    expect(result.current.style.styleState.shapeThickness).toBe(5);
  });
});
