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

  test.each(["pdf-to-word", "ocr-pdf"])(
    "%s needed an external service and still needs sign-in",
    (endpoint) => {
      expect(requiresSignIn(endpoint)).toBe(true);
    },
  );
});
