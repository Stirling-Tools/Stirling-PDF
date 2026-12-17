import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MODES } from "../src/lib/modes";
import { GROUP_TIER, MODE_WEIGHTS, modelSize, tierOf, timingLabel } from "../src/lib/tiers";

const models = JSON.parse(readFileSync(new URL("../../../engine/models.json", import.meta.url), "utf8")).models as Array<{ id: string; group: string; sizeMb?: number; licence: string }>;

describe("tiers", () => {
  it("copies model sizes and licences from engine/models.json", () => {
    for (const w of Object.values(MODE_WEIGHTS)) {
      for (const m of w.models) {
        const src = models.find((x) => x.id === m.id);
        expect(src, m.id).toBeDefined();
        expect(m.sizeMb, m.id).toBe(src!.sizeMb ?? null);
        expect(src!.licence).toBe("Apache-2.0");
      }
    }
  });

  it("puts every engine model group in a tier", () => {
    for (const m of models) expect(GROUP_TIER[m.group], m.group).toBeDefined();
  });

  it("places modes in the requested classes", () => {
    expect(MODES.map((m) => [m.id, tierOf(m.id).id])).toEqual([
      ["fast", "rules"],
      ["layout", "lite"],
      ["order", "lite"],
      ["tables", "lite"],
      ["ocr", "lite"],
      ["forms", "lite"],
      ["vision", "fat"],
      ["docling", "fat"],
      ["auto", "combined"],
    ]);
  });

  it("formats size and timing", () => {
    expect(modelSize(MODE_WEIGHTS.fast)).toBe("no model");
    expect(modelSize(MODE_WEIGHTS.layout)).toBe("129.7 to 171.2 MB");
    expect(modelSize(MODE_WEIGHTS.tables)).toBe("179.0 MB");
    expect(modelSize(MODE_WEIGHTS.docling)).toBe("413.7 MB");
    expect(timingLabel({ ...MODE_WEIGHTS.fast, timing: null })).toBe("not measured");
  });
});
