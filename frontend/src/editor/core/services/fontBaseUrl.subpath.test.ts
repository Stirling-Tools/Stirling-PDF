// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@editor/services/apiClientConfig", () => ({
  getApiBaseUrl: () => "/",
}));
vi.mock("@editor/constants/app", () => ({ BASE_PATH: "/app" }));

import { getFontBaseUrl } from "@editor/services/fontBaseUrl";

afterEach(() => {
  delete window.STIRLING_PDF_API_BASE_URL;
});

describe("getFontBaseUrl under a static subpath", () => {
  it("keeps BASE_PATH when the build's API base is the root slash", () => {
    expect(getFontBaseUrl()).toBe(`${window.location.origin}/app/fonts`);
  });

  it("preserves an explicit root runtime override over BASE_PATH", () => {
    window.STIRLING_PDF_API_BASE_URL = "/";
    expect(getFontBaseUrl()).toBe(`${window.location.origin}/fonts`);
  });
});
