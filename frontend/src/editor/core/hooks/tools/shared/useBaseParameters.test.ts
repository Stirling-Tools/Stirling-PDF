import { describe, expect, test } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useBaseParameters } from "@editor/hooks/tools/shared/useBaseParameters";
import {
  claimToolSettings,
  offerToolSettings,
} from "@editor/hooks/tools/shared/toolParameterPresets";

interface Settings {
  level: number;
  mode: string;
}

const config = {
  defaultParameters: { level: 5, mode: "quality" },
  endpointName: "squash-pdf",
};

describe("offered tool settings", () => {
  test("a tool opened after the offer starts with those settings", () => {
    offerToolSettings("squash-pdf", { level: 9 });

    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    expect(result.current.parameters).toEqual({ level: 9, mode: "quality" });
    expect(claimToolSettings("squash-pdf")).toBeUndefined();
  });

  test("an open tool takes an offer straight away", () => {
    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    act(() => offerToolSettings("squash-pdf", { mode: "filesize" }));

    expect(result.current.parameters).toEqual({ level: 5, mode: "filesize" });
  });

  test("an offer for another tool is left alone", () => {
    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    act(() => offerToolSettings("rotate-pdf", { level: 1 }));

    expect(result.current.parameters).toEqual(config.defaultParameters);
    expect(claimToolSettings("rotate-pdf")).toEqual({ level: 1 });
  });
});
