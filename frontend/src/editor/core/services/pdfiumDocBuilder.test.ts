import { describe, expect, it } from "vitest";
import { StandardFont } from "@editor/services/pdfiumDocBuilder";

describe("StandardFont.assertDrawable", () => {
  it("accepts WinAnsi text, including its typographic punctuation", () => {
    expect(() =>
      StandardFont.assertDrawable("Café – “quoted” €5 • §7.1 ½\n"),
    ).not.toThrow();
  });

  it.each(["฿1,250", "مرحبا", "Отчёт", "报告", "→"])(
    "rejects %s, which Helvetica cannot draw",
    (text) => {
      expect(() => StandardFont.assertDrawable(text)).toThrow(/HarfBuzz/);
    },
  );
});
