import { describe, expect, it } from "vitest";
import {
  sameLabels,
  type FileVerdicts,
} from "@editor/services/classifyComparison";
import type { HeuristicResult } from "@editor/services/heuristic/types";
import type { RulesVerdict } from "@editor/services/rulesClassifier";

function heuristic(labels: string[]): HeuristicResult {
  return { labels, confidence: "high", score: 1, language: "en", packs: [] };
}

function rules(labels: string[]): RulesVerdict {
  return {
    labels,
    confidence: "high",
    probability: 1,
    score: 1,
    candidates: [],
  };
}

function file(verdicts: Partial<FileVerdicts>): FileVerdicts {
  return {
    fileName: "a.pdf",
    typescript: null,
    rustBrowser: null,
    rustServer: null,
    rustServerWasm: null,
    ...verdicts,
  };
}

describe("sameLabels", () => {
  it("is true when every classifier gave the same labels in the same order", () => {
    expect(
      sameLabels(
        file({
          typescript: heuristic(["invoice", "receipt"]),
          rustBrowser: rules(["invoice", "receipt"]),
          rustServer: rules(["invoice", "receipt"]),
          rustServerWasm: rules(["invoice", "receipt"]),
        }),
      ),
    ).toBe(true);
  });

  it("is false when one classifier differs, including in order", () => {
    expect(
      sameLabels(
        file({
          typescript: heuristic(["receipt", "invoice"]),
          rustBrowser: rules(["invoice", "receipt"]),
          rustServer: rules(["invoice", "receipt"]),
        }),
      ),
    ).toBe(false);
  });

  it("compares only the classifiers that gave a verdict", () => {
    expect(
      sameLabels(file({ typescript: heuristic([]), rustBrowser: rules([]) })),
    ).toBe(true);
  });

  it("is null with fewer than two verdicts", () => {
    expect(sameLabels(file({ rustServer: rules(["nda"]) }))).toBeNull();
  });
});
