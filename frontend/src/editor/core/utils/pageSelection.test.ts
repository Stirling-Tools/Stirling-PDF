// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  resolvePageSelection,
  validatePageNumbers,
} from "@editor/utils/pageSelection";

describe("validatePageNumbers", () => {
  test("applies the same n-function template limits as the resolver", () => {
    expect(validatePageNumbers("n".repeat(8))).toBe(true);
    expect(validatePageNumbers("n".repeat(9))).toBe(false);
    expect(validatePageNumbers("n+1".repeat(11))).toBe(false);
    expect(validatePageNumbers("n+")).toBe(false);
    expect(validatePageNumbers("2n+1")).toBe(true);
  });
});

describe("resolvePageSelection", () => {
  test("reads pages, ranges and 'all'", () => {
    expect(resolvePageSelection("all", 3)).toEqual([1, 2, 3]);
    expect(resolvePageSelection(" 4, 1 ,2-3", 10)).toEqual([1, 2, 3, 4]);
    expect(resolvePageSelection("0-2", 5)).toEqual([1, 2]);
  });

  test("runs an open range to the last page", () => {
    expect(resolvePageSelection("1,3-", 6)).toEqual([1, 3, 4, 5, 6]);
  });

  test("starts n at 1, as the crop request does", () => {
    expect(resolvePageSelection("3n+1", 10)).toEqual([4, 7, 10]);
    expect(resolvePageSelection("2n-1", 6)).toEqual([1, 3, 5]);
    expect(resolvePageSelection("n", 3)).toEqual([1, 2, 3]);
  });

  test("truncates fractional results toward zero", () => {
    expect(resolvePageSelection("n/2", 4)).toEqual([1, 2]);
  });

  test("multiplies implicitly before n and around parentheses", () => {
    expect(resolvePageSelection("n(n+1)/2", 10)).toEqual([1, 3, 6, 10]);
    expect(resolvePageSelection("nn", 9)).toEqual([1, 4, 9]);
    expect(resolvePageSelection("(n)(2)", 4)).toEqual([2, 4]);
    expect(resolvePageSelection("((n+1))", 5)).toEqual([2, 3, 4, 5]);
    expect(resolvePageSelection("(2*(n+1))", 8)).toEqual([4, 6, 8]);
  });

  test("drops tokens the backend drops", () => {
    expect(resolvePageSelection("n+,5-3,abc,-2,1--3,1-5-9,7", 10)).toEqual([7]);
  });

  test("allows full-document ranges on documents over 10,000 pages", () => {
    const pages = resolvePageSelection("1-", 12_000);
    expect(pages).toHaveLength(12_000);
    expect(pages[0]).toBe(1);
    expect(pages[11_999]).toBe(12_000);
  });

  test("bounds the work by the page count, not by the expression", () => {
    expect(resolvePageSelection("1,1n-1000000000000", 3)).toEqual([1]);
    expect(resolvePageSelection("1-2000000000", 3)).toEqual([1, 2, 3]);
  });

  test("keeps sorted first-seen output for overlapping ranges", () => {
    expect(resolvePageSelection("3-5,1-3,4-6", 6)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("bounds overlapping range expansion", () => {
    const selection = Array.from(
      { length: 20 },
      (_, i) => `${i + 1}-10000`,
    ).join(",");
    expect(resolvePageSelection(selection, 10000)).toEqual([]);
  });

  test("drops over-complex n-functions like the backend", () => {
    expect(
      resolvePageSelection("n".repeat(1500) + "2-2" + "n".repeat(500), 6652),
    ).toEqual([]);
    expect(resolvePageSelection("n".repeat(9), 10)).toEqual([]);
    expect(resolvePageSelection("n+1".repeat(11), 10)).toEqual([]);
  });

  test("deduplicates repeated n-functions and caps many distinct expressions", () => {
    const repeated = Array.from({ length: 100 }, () => "n").join(",");
    expect(resolvePageSelection(repeated, 10_000)).toHaveLength(10_000);

    const manyDistinct = Array.from(
      { length: 100 },
      (_, i) => `n+${i + 1}`,
    ).join(",");
    expect(resolvePageSelection(manyDistinct, 10_000)).toEqual([]);
  });
});
