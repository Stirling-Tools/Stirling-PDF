import { describe, expect, test } from "vitest";
import {
  buildConvertFormData,
  convertFromApiParams,
  convertToApiParams,
} from "@editor/hooks/tools/convert/useConvertOperation";
import { defaultParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import type { ConvertParameters } from "@editor/hooks/tools/convert/useConvertParameters";

const pdf = new File(["%PDF-1.7"], "tables.pdf", { type: "application/pdf" });

const toCsv = (singleFile: boolean): ConvertParameters => ({
  ...defaultParameters,
  fromExtension: "pdf",
  toExtension: "csv",
  pdfToCsvOptions: { singleFile },
});

describe("PDF to CSV request", () => {
  test.each([false, true])("sends singleFile=%s", (singleFile) => {
    const form = buildConvertFormData(toCsv(singleFile), [pdf]);
    expect(form.get("singleFile")).toBe(String(singleFile));
    expect(form.get("pageNumbers")).toBe("all");
  });

  test("keeps the single-file choice through a saved automation step", () => {
    const restored = convertFromApiParams(convertToApiParams(toCsv(true)));
    expect(restored.pdfToCsvOptions).toEqual({ singleFile: true });
  });
});
