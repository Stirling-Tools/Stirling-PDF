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
  grayscale: boolean;
  languages: string[];
}

const config = {
  defaultParameters: {
    level: 5,
    mode: "quality",
    grayscale: false,
    languages: ["eng"],
  },
  endpointName: "squash-pdf",
};

describe("offered tool settings", () => {
  test("a tool opened after the offer starts with those settings and says which it took", async () => {
    const accepted = offerToolSettings("squash-pdf", { level: 9 });

    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    expect(result.current.parameters.level).toBe(9);
    await expect(accepted).resolves.toEqual(["level"]);
    expect(claimToolSettings("squash-pdf")).toBeUndefined();
  });

  test("an open tool takes an offer straight away", () => {
    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    act(() => {
      void offerToolSettings("squash-pdf", {
        grayscale: true,
        languages: ["fra"],
      });
    });

    expect(result.current.parameters).toMatchObject({
      grayscale: true,
      languages: ["fra"],
    });
  });

  test("settings the tool does not have, or of the wrong type, are left out", async () => {
    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    let accepted: Promise<string[]> = Promise.resolve([]);
    act(() => {
      accepted = offerToolSettings("squash-pdf", {
        level: "9",
        grayscale: true,
        teamMemberToRemove: "someone",
      });
    });

    expect(result.current.parameters).toEqual({
      ...config.defaultParameters,
      grayscale: true,
    });
    await expect(accepted).resolves.toEqual(["grayscale"]);
  });

  test("an offer for another tool is left alone", () => {
    const { result } = renderHook(() => useBaseParameters<Settings>(config));

    act(() => {
      void offerToolSettings("rotate-pdf", { level: 1 });
    });

    expect(result.current.parameters).toEqual(config.defaultParameters);
    expect(claimToolSettings("rotate-pdf")?.settings).toEqual({ level: 1 });
  });
});
