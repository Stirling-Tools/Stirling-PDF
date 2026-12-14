import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAnnotationStyleState } from "@editor/tools/annotate/useAnnotationStyleState";
import { DEFAULT_TEXT_ANNOTATION_STYLE } from "@editor/tools/annotate/textAnnotationStyleStorage";

const STORAGE_KEY = "stirling.annotate.textStyle";

describe("useAnnotationStyleState text style", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("starts from the defaults when nothing is stored", () => {
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject(
      DEFAULT_TEXT_ANNOTATION_STYLE,
    );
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
      ...DEFAULT_TEXT_ANNOTATION_STYLE,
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
      ...DEFAULT_TEXT_ANNOTATION_STYLE,
      textSize: 20,
    });
  });

  it("ignores an entry that is not JSON", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not json");
    const { result } = renderHook(() => useAnnotationStyleState());
    expect(result.current.styleState).toMatchObject(
      DEFAULT_TEXT_ANNOTATION_STYLE,
    );
  });
});
