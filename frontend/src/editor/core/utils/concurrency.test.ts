import { describe, expect, test } from "vitest";
import { mapWithConcurrency } from "@editor/utils/concurrency";

describe("mapWithConcurrency", () => {
  test("returns empty array for empty input", async () => {
    expect(await mapWithConcurrency([], 4, async (x) => x)).toEqual([]);
  });

  test("preserves input order while bounding concurrent executions", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const input = [1, 2, 3, 4, 5, 6, 7];

    const output = await mapWithConcurrency(input, 2, async (value) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return value * 10;
    });

    expect(output).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(maxInFlight).toBeLessThanOrEqual(2);
  });
});
