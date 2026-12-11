import { describe, expect, test } from "vitest";
import {
  buildConvertFormData,
  convertFromApiParams,
  convertToApiParams,
} from "@editor/hooks/tools/convert/useConvertOperation";
import { defaultParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import type { ConvertParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import {
  TABLE_DETECTION_LEVELS,
  type TableDetection,
} from "@editor/constants/convertConstants";

const pdf = new File(["%PDF-1.7"], "tables.pdf", { type: "application/pdf" });

const fromPdf = (
  toExtension: "csv" | "xlsx",
  detection: TableDetection,
): ConvertParameters => ({
  ...defaultParameters,
  fromExtension: "pdf",
  toExtension,
  tableOptions: { detection },
});

describe.each(["csv", "xlsx"] as const)("PDF to %s table detection", (to) => {
  test("is balanced unless chosen", () => {
    const form = buildConvertFormData(
      { ...defaultParameters, fromExtension: "pdf", toExtension: to },
      [pdf],
    );
    expect(form.get("tableDetection")).toBe("BALANCED");
  });

  test.each(TABLE_DETECTION_LEVELS)("sends %s", (detection) => {
    const form = buildConvertFormData(fromPdf(to, detection), [pdf]);
    expect(form.get("tableDetection")).toBe(detection);
  });

  test("keeps the level through a saved automation step", () => {
    const restored = convertFromApiParams(
      convertToApiParams(fromPdf(to, "STRICT")),
    );
    expect(restored.tableOptions).toEqual({ detection: "STRICT" });
  });
});
