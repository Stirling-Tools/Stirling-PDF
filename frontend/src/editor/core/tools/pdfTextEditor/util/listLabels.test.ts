import { describe, expect, test } from "vitest";
import { listLabel } from "@editor/tools/pdfTextEditor/util/listLabels";

describe("listLabel", () => {
  test.each([
    ["• Milk", 0, 1, "bullet", "Disc"],
    ["  ◦ Milk", 2, 3, "bullet", "Circle"],
    ["▪ Milk", 0, 1, "bullet", "Square"],
    ["– Milk", 0, 1, "dash", null],
    ["1. Apples", 0, 2, "ordered", "Decimal"],
    ["12) Apples", 0, 3, "ordered", "Decimal"],
    ["(a) Green", 0, 3, "ordered", "LowerAlpha"],
    ["B. Red", 0, 2, "ordered", "UpperAlpha"],
    ["i. First", 0, 2, "ordered", "LowerRoman"],
    ["IV. Fourth", 0, 3, "ordered", "UpperRoman"],
  ])("reads %j", (text, start, end, kind, numbering) => {
    expect(listLabel(text)).toEqual({ start, end, kind, numbering });
  });

  test.each([
    "Milk",
    "I am here",
    "•",
    "1.",
    "(1. Apples",
    "1.5 litres",
    "Figure 1. Revenue",
  ])("reads no label in %j", (text) => {
    expect(listLabel(text)).toBeNull();
  });
});
