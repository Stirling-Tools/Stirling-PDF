// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAnnotationStyleState } from "@editor/tools/annotate/useAnnotationStyleState";
import { DEFAULT_ANNOTATION_STYLE } from "@editor/tools/annotate/rememberedAnnotationStyle";

const STORAGE_KEY = "stirling.annotate.style";

describe("useAnnotationStyleState remembered style", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("starts from the defaults when nothing is stored", () => {
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject(DEFAULT_ANNOTATION_STYLE);
  });

  it("gives the next session the text style last used", () => {
    const first = renderHook(() => useAnnotationStyleState());
    act(() => {
      first.result.current.styleActions.setTextColor("#e53935");
      first.result.current.styleActions.setTextSize(10);
      first.result.current.styleActions.setTextAlignment("center");
      first.result.current.styleActions.setTextBackgroundColor("#ffffff");
    });
    first.unmount();

    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject({
      textColor: "#e53935",
      textSize: 10,
      textAlignment: "center",
      textBackgroundColor: "#ffffff",
    });
    expect(result.current.buildToolOptions("text")).toMatchObject({
      textColor: "#e53935",
      fontSize: 10,
      textAlign: 1,
      fillColor: "#ffffff",
    });
  });

  it("gives the next session the pen, shape and highlight styles last used", () => {
    const first = renderHook(() => useAnnotationStyleState());
    act(() => {
      const actions = first.result.current.styleActions;
      actions.setInkColor("#e53935");
      actions.setInkWidth(5);
      actions.setShapeStrokeColor("#1e88e5");
      actions.setShapeFillColor("#ffd54f");
      actions.setShapeThickness(0);
      actions.setHighlightColor("#00acc1");
      actions.setHighlightOpacity(40);
    });
    first.unmount();

    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject({
      inkColor: "#e53935",
      inkWidth: 5,
      shapeStrokeColor: "#1e88e5",
      shapeFillColor: "#ffd54f",
      shapeThickness: 0,
      highlightColor: "#00acc1",
      highlightOpacity: 40,
    });
  });

  it("keeps a shape with no fill unfilled after a reload", () => {
    const first = renderHook(() => useAnnotationStyleState());
    act(() => {
      first.result.current.styleActions.setShapeFillColor("#ffd54f");
      first.result.current.styleActions.setShapeFillColor("transparent");
    });
    first.unmount();

    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState.shapeFillColor).toBe("transparent");
  });

  it("keeps a note with no background after a reload", () => {
    const first = renderHook(() => useAnnotationStyleState());
    act(() => first.result.current.applyStyle({ noteBackgroundColor: "" }));
    first.unmount();

    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState.noteBackgroundColor).toBe("");
  });

  it("drops stored sizes, widths and opacities out of range", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        inkWidth: -1,
        shapeOpacity: 140,
        shapeThickness: 3,
        textSize: 72,
      }),
    );
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject({
      inkWidth: DEFAULT_ANNOTATION_STYLE.inkWidth,
      shapeOpacity: DEFAULT_ANNOTATION_STYLE.shapeOpacity,
      shapeThickness: 3,
      textSize: DEFAULT_ANNOTATION_STYLE.textSize,
    });
  });

  it("keeps the valid fields of a partly malformed entry", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        textColor: "#e53935",
        textSize: "big",
        textAlignment: "justify",
      }),
    );
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject({
      ...DEFAULT_ANNOTATION_STYLE,
      textColor: "#e53935",
    });
  });

  it("drops stored colours that are not hex colours", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        textColor: "not-a-color",
        textBackgroundColor: "not-a-color",
        textSize: 20,
      }),
    );
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject({
      ...DEFAULT_ANNOTATION_STYLE,
      textSize: 20,
    });
  });

  it("ignores an entry that is not JSON", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject(DEFAULT_ANNOTATION_STYLE);
  });
});

describe("useAnnotationStyleState tool options", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("applies every field of a patch", () => {
    const { result } = renderHook(() => useAnnotationStyleState());
    act(() =>
      result.current.applyStyle({ inkColor: "#cc0000", shapeFillOpacity: 40 }),
    );
    expect(result.current.styleState).toEqual({
      ...DEFAULT_ANNOTATION_STYLE,
      inkColor: "#cc0000",
      shapeFillOpacity: 40,
    });
  });

  it("clears the fill of a text box whose background is removed", () => {
    const { result } = renderHook(() => useAnnotationStyleState());
    act(() => result.current.applyStyle({ textBackgroundColor: "#ffd54f" }));
    act(() => result.current.applyStyle({ textBackgroundColor: "" }));
    expect(result.current.buildToolOptions("text").fillColor).toBe(
      "transparent",
    );
  });

  it("still draws lines while the shape border they share a width with is off", () => {
    const { result } = renderHook(() => useAnnotationStyleState());
    act(() => result.current.applyStyle({ shapeThickness: 0 }));
    expect(result.current.buildToolOptions("square").borderWidth).toBe(0);
    expect(result.current.buildToolOptions("line").borderWidth).toBe(1);
    expect(result.current.buildToolOptions("polyline").borderWidth).toBe(1);
  });
});
