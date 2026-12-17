import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sampleToSwitch, splitByFit } from "../src/lib/sampleFit";
import type { Sample } from "../src/types";

const manifest = JSON.parse(readFileSync(new URL("../../../samples/manifest.json", import.meta.url), "utf8")) as Sample[];
const fitting = (mode: string) => manifest.filter((s) => s.bestModes?.includes(mode)).map((s) => s.id).sort();

describe("mode-aware samples", () => {
  it("manifest bestModes match the agreed lists", () => {
    expect(fitting("tables")).toEqual(["annual-report", "invoice", "mixed", "research-paper"]);
    expect(fitting("forms")).toEqual(["flat-form", "form", "mixed"]);
    expect(fitting("ocr")).toEqual(["mixed", "scanned-letter"]);
    expect(fitting("order")).toEqual(["annual-report", "research-paper"]);
  });

  it("splits fitting samples first, manifest order kept", () => {
    const { fit, rest } = splitByFit(manifest, "ocr");
    expect(fit.map((s) => s.id)).toEqual(["scanned-letter", "mixed"]);
    expect(rest.length).toBe(manifest.length - 2);
  });

  it("switches only when the current sample does not fit", () => {
    expect(sampleToSwitch(manifest, "invoice", "tables")).toBeNull();
    expect(sampleToSwitch(manifest, "invoice", "ocr")?.id).toBe("scanned-letter");
    expect(sampleToSwitch(manifest, "hidden-text", "order")?.id).toBe("research-paper");
    expect(sampleToSwitch(manifest, null, "ocr")).toBeNull();
  });
});
