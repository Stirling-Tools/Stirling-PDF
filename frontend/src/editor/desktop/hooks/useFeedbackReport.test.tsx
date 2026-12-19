// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  NavigationStateContext,
  type NavigationContextStateValue,
} from "@editor/contexts/NavigationContext";
import { useSaasAppConfig } from "@editor/hooks/useSaasAppConfig";
import { useFeedbackReport } from "@editor/hooks/useFeedbackReport";

const { connection } = vi.hoisted(() => ({ connection: { saas: false } }));

vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { appVersion: "3.5.0" } }),
}));
vi.mock("@editor/hooks/useSaaSMode", () => ({
  useSaaSMode: () => connection.saas,
}));
vi.mock("@editor/hooks/useSaasAppConfig", () => ({
  useSaasAppConfig: vi.fn((enabled = true) =>
    enabled ? { appVersion: "3.7.0" } : null,
  ),
}));

const navigation: NavigationContextStateValue = {
  workbench: "pageEditor",
  selectedTool: "compress",
  hasUnsavedChanges: false,
  pendingNavigation: null,
  showNavigationWarning: false,
};

function reportAt(path: string, state?: NavigationContextStateValue) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>
      <NavigationStateContext.Provider value={state}>
        {children}
      </NavigationStateContext.Provider>
    </MemoryRouter>
  );
  return renderHook(() => useFeedbackReport(), { wrapper }).result.current;
}

describe("useFeedbackReport (desktop)", () => {
  beforeEach(() => {
    connection.saas = false;
  });

  it("disables cloud config on self-hosted connections", () => {
    reportAt("/", navigation);
    expect(useSaasAppConfig).toHaveBeenLastCalledWith(false);
  });

  it("reports the open tool and view", () => {
    expect(reportAt("/compress", navigation)).toEqual({
      appVersion: __APP_VERSION__,
      serverVersion: "3.5.0",
      tool: "compress",
      view: "pageEditor",
    });
  });

  it("reports the cloud's version, not the bundled backend's, on Stirling Cloud", () => {
    connection.saas = true;
    expect(reportAt("/", navigation).serverVersion).toBe("3.7.0");
  });

  it("reports the Processor page without the ids in its path", () => {
    const report = reportAt("/processor/policies/secret-id");
    expect(report.view).toBe("processor:policies");
    expect(JSON.stringify(report)).not.toContain("secret-id");
  });
});
