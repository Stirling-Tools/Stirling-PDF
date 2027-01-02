// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFileSources } from "@editor/components/shared/useFileSources";
import apiClient from "@editor/services/apiClient";

const library = vi.hoisted(() => ({ allFiles: [] as object[] }));
vi.mock("@editor/services/apiClient", () => ({ default: { get: vi.fn() } }));
vi.mock("@editor/contexts/FilesPageContext", () => ({
  useFilesPage: () => library,
}));
vi.mock("@editor/contexts/FilesModalContext", () => ({
  useFilesModalContext: () => ({}),
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { storageEnabled: true } }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => ({}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: String }) }));

describe("useFileSources", () => {
  beforeEach(() => {
    library.allFiles = [];
  });

  const offered = () =>
    renderHook(() => useFileSources()).result.current.sources.map(
      ({ key }) => key,
    );

  it("offers the library once the page has files, without its own request", () => {
    expect(offered()).toEqual(["computer"]);
    library.allFiles = [{}];
    expect(offered()).toEqual(["computer", "library"]);
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});
