// @vitest-environment node
import { describe, expect, test } from "vitest";
import { requiresSignIn } from "@editor/services/signInRequiredEndpoints";

describe("requiresSignIn", () => {
  test.each(["pdf-to-xlsx", "pdf-to-csv"])(
    "%s stays free: it ran offline without an account before Office Convert",
    (endpoint) => {
      expect(requiresSignIn(endpoint)).toBe(false);
    },
  );

  test("a tool that needed an external service still needs sign-in", () => {
    expect(requiresSignIn("pdf-to-word")).toBe(true);
  });
});
