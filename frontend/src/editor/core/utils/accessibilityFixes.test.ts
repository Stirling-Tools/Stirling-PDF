import { describe, expect, it } from "vitest";
import type { AccessibilityIssue } from "@editor/types/checkAccessibility";
import {
  conformanceClaimFixFor,
  fixTargetFor,
  hasUntaggedContent,
  profilePart,
} from "@editor/utils/accessibilityFixes";

function issue(
  specification: string,
  clause: string,
  testNumber: string,
): AccessibilityIssue {
  return {
    clause,
    testNumber,
    specification,
    message: "",
    severity: "error",
    occurrences: 1,
    autoFixable: false,
  };
}

describe("fixTargetFor", () => {
  it.each([
    ["PDF/UA-1", "7.1", "3", "untagged"],
    ["PDF/UA-1", "7.3", "1", "image"],
    ["PDF/UA-1", "7.4.2", "1", "heading"],
    ["PDF/UA-1", "7.18.5", "1", "link"],
    ["PDF/UA-1", "7.18.5", "2", "link"],
    ["PDF/UA-1", "6.2", "1", "markedTagged"],
    ["PDF/UA-1", "7.18.3", "1", "tabOrder"],
    ["PDF/UA-2", "8.9.3.3", "1", "tabOrder"],
    ["PDF/UA-1", "7.1", "9", "documentTitle"],
    ["PDF/UA-1", "7.1", "10", "documentTitle"],
    ["PDF/UA-2", "8.11.1", "1", "documentTitle"],
    ["PDF/UA-2", "8.11.2", "1", "documentTitle"],
    ["PDF/UA-1", "7.18.4", "1", "formField"],
    ["PDF/UA-1", "7.18.1", "1", "annotation"],
    ["PDF/UA-1", "7.18.1", "2", "annotation"],
    ["PDF/UA-2", "8.10.1", "1", "formField"],
    ["PDF/UA-2", "8.9.2.3", "1", "annotation"],
    ["PDF/UA-2", "8.2.2", "1", "untagged"],
    ["PDF/UA-2", "8.2.5.28.2", "1", "image"],
    ["PDF/UA-1", "7.21.4.1", "1", "embedFonts"],
    ["PDF/UA-2", "8.4.5.5.1", "1", "embedFonts"],
  ])("sends %s §%s-%s to %s", (spec, clause, test, target) => {
    expect(fixTargetFor(issue(spec, clause, test))).toBe(target);
  });

  it.each([
    ["form field description", "PDF/UA-1", "7.18.1", "3"],
    ["glyph width", "PDF/UA-1", "7.21.5", "1"],
    ["rule we have no wording for", "PDF/UA-1", "7.5", "1"],
    // The report sets the language beside these, in its Language area.
    ["document language", "PDF/UA-1", "7.2", "34"],
    ["content language", "PDF/UA-2", "8.4.4", "1"],
  ])("offers no fix for a %s rule", (_name, spec, clause, test) => {
    expect(fixTargetFor(issue(spec, clause, test))).toBeNull();
  });
});

describe("hasUntaggedContent", () => {
  it("finds untagged content under either profile", () => {
    expect(hasUntaggedContent([issue("PDF/UA-1", "7.1", "3")])).toBe(true);
    expect(hasUntaggedContent([issue("PDF/UA-2", "8.2.2", "1")])).toBe(true);
  });

  it("ignores every other failure, the tagged flag's included", () => {
    expect(
      hasUntaggedContent([
        issue("PDF/UA-1", "6.2", "1"),
        issue("PDF/UA-1", "7.3", "1"),
      ]),
    ).toBe(false);
  });
});

describe("conformanceClaimFixFor", () => {
  it.each([
    ["PDF/UA-1", "5", "1", 1],
    ["PDF/UA-1", "5", "3", 1],
    ["PDF/UA-1", "5", "5", 1],
    ["PDF/UA-2", "5", "1", 2],
    ["PDF/UA-2", "5", "4", 2],
  ])(
    "declares the part %s clause %s-%s was checked against",
    (spec, clause, test, part) => {
      expect(conformanceClaimFixFor(issue(spec, clause, test))).toBe(part);
    },
  );

  it("offers no declaration for other rules", () => {
    expect(conformanceClaimFixFor(issue("PDF/UA-1", "6.2", "1"))).toBeNull();
  });
});

describe("profilePart", () => {
  it.each([
    ["PDF/UA-1", 1],
    ["PDF/UA-2", 2],
    ["PDF/A-2b", null],
    [undefined, null],
  ])("reads %s as %s", (profile, part) => {
    expect(profilePart(profile)).toBe(part);
  });
});
