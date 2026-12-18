// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useImageFile } from "@editor/hooks/tools/certSign/useImageFile";
import { rememberDecodedImage } from "@editor/utils/decodedImages";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useImageFile", () => {
  test("returns a known image on the render its blob arrives, with no gap", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unused");
    const first = new Blob(["a"], { type: "image/png" });
    const second = new Blob(["b"], { type: "image/png" });
    const firstImage = new Image();
    const secondImage = new Image();
    rememberDecodedImage(first, firstImage);
    rememberDecodedImage(second, secondImage);

    const initialProps: { blob: Blob | null } = { blob: first };
    const { result, rerender } = renderHook(({ blob }) => useImageFile(blob), {
      initialProps,
    });
    expect(result.current).toBe(firstImage);

    rerender({ blob: second });
    expect(result.current).toBe(secondImage);

    rerender({ blob: null });
    expect(result.current).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  test("is null for an unknown blob until it loads", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pending");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const { result } = renderHook(() =>
      useImageFile(new Blob(["c"], { type: "image/png" })),
    );
    expect(result.current).toBeNull();
  });
});
