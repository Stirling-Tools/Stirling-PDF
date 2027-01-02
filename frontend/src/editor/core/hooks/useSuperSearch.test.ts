import React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-router-dom", () => ({
  useNavigate: vi.fn(),
}));

vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: vi.fn(),
}));

vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationActions: vi.fn(),
}));

vi.mock("@editor/contexts/ViewerContext", () => ({
  ViewerContext: React.createContext(null),
}));

vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: vi.fn(),
}));

vi.mock("@editor/contexts/file/fileHooks", () => ({
  useFileActions: vi.fn(),
}));

vi.mock("@editor/auth/UseSession", () => ({
  useAuth: vi.fn(() => ({
    portalAccess: false,
    isAdmin: false,
    role: null,
  })),
}));

vi.mock("@editor/services/fileStorage", () => ({
  fileStorage: {
    getLeafStirlingFileStubs: vi.fn(),
  },
}));

vi.mock("@editor/data/settingsSearchIndex", () => ({
  SETTINGS_SEARCH_INDEX: [
    {
      section: "email",
      anchor: "smtp-host",
      labelKey: "settings.email.smtpHost",
      labelFallback: "SMTP host",
      keywords: ["smtp"],
    },
  ],
}));

vi.mock("@editor/data/settingsSectionRegistry", () => ({
  SETTINGS_SECTION_REGISTRY: [
    {
      key: "general",
      labelKey: "settings.general.title",
      labelFallback: "General",
      keywords: ["general"],
    },
    {
      key: "email",
      labelKey: "settings.email.title",
      labelFallback: "Email",
      keywords: ["mail"],
      requiresLogin: true,
    },
    {
      key: "admin",
      labelKey: "settings.admin.title",
      labelFallback: "Admin",
      keywords: ["admin"],
      adminArea: true,
    },
    {
      key: "teams",
      labelKey: "settings.teams.title",
      labelFallback: "Team",
      keywords: ["team"],
      requiresAccount: true,
    },
  ],
}));

vi.mock("@editor/data/settingsContentSearch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@editor/data/settingsContentSearch")>();
  return {
    ...actual,
    findSettingsContentMatch: vi.fn((section: string, query: string) => {
      if (query === "smtp" && (section === "general" || section === "email")) {
        return { section, query };
      }
      return null;
    }),
    buildMatchSnippet: vi.fn(
      (_match: unknown, query: string) => `Match: ${query}`,
    ),
  };
});

vi.mock("@editor/data/processorSearchIndex", () => ({
  PROCESSOR_SEARCH_INDEX: [
    {
      id: "users",
      labelKey: "superSearch.processor.users",
      labelFallback: "Users",
      path: "/users",
      keywords: ["members"],
    },
    {
      id: "docs",
      labelKey: "superSearch.processor.docs",
      labelFallback: "Docs",
      path: "",
      externalUrl: "https://example.com/docs",
      keywords: ["manual"],
    },
  ],
}));

import type { TFunction } from "i18next";
import {
  assembleSuperSearchGroups,
  rankAccessibilityResults,
  rankProcessorResults,
  rankSettingsResults,
  rankToolResults,
} from "@editor/hooks/useSuperSearch";

const t = ((key: string, fallback?: string) =>
  fallback ?? key) as unknown as TFunction;

describe("useSuperSearch helpers", () => {
  it("drops empty groups and preserves the requested group order", () => {
    const groups = assembleSuperSearchGroups(
      {
        tools: [
          {
            key: "tool:rotate",
            group: "tools",
            title: "Rotate",
            score: 60,
            onSelect: vi.fn(),
          },
        ],
        processor: [
          {
            key: "processor:users",
            group: "processor",
            title: "Users",
            score: 70,
            onSelect: vi.fn(),
          },
        ],
      },
      t,
      ["processor", "settings", "tools", "files"],
    );

    expect(groups.map((group) => group.id)).toEqual(["processor", "tools"]);
    expect(groups.map((group) => group.label)).toEqual(["Processor", "Tools"]);
  });

  it("finds a review action by what it fixes and opens the review there", () => {
    const openAccessibility = vi.fn();

    const results = rankAccessibilityResults("alt text", t, openAccessibility);

    expect(results[0]).toMatchObject({
      key: "accessibility:image",
      group: "tools",
      title: "Describe the images",
      subtitle: "PDF accessibility",
    });
    void results[0]?.onSelect();
    expect(openAccessibility).toHaveBeenCalledWith({
      kind: "review",
      start: "image",
    });
  });

  it("opens auto-tagging as a tagging of every page", () => {
    const openAccessibility = vi.fn();

    const [first] = rankAccessibilityResults("auto-tag", t, openAccessibility);
    void first?.onSelect();

    expect(openAccessibility).toHaveBeenCalledWith({
      kind: "review",
      start: "untagged",
      autoTag: true,
    });
  });

  it("opens a document setting at its control in the report", () => {
    const openAccessibility = vi.fn();

    const [first] = rankAccessibilityResults(
      "document title",
      t,
      openAccessibility,
    );
    void first?.onSelect();

    expect(openAccessibility).toHaveBeenCalledWith({
      kind: "report",
      control: "documentTitle",
    });
  });

  it("prefers row-level setting hits and skips duplicate content matches", () => {
    const openSettings = vi.fn();

    const results = rankSettingsResults(
      "smtp",
      t,
      {
        isAdmin: false,
        loginEnabled: true,
      },
      openSettings,
    );

    expect(results.map((result) => result.key)).toEqual([
      "setting:email:smtp-host",
      "setting-content:general",
    ]);

    void results[0]?.onSelect();
    expect(openSettings).toHaveBeenCalledWith("email", "smtp-host");
  });

  it("keeps gated settings hidden while app config is unresolved", () => {
    const results = rankSettingsResults("admin", t, null, vi.fn());

    expect(results).toEqual([]);
    expect(rankSettingsResults("team", t, null, vi.fn())).toEqual([]);
  });

  it("respects showSettingsWhenNoLogin for the no-login admin preview", () => {
    const noLoginGates = { isAdmin: false, loginEnabled: false };

    // Default (flag unset / true): no-login mode keeps the admin preview.
    const shown = rankSettingsResults("admin", t, noLoginGates, vi.fn());
    expect(shown.map((result) => result.key)).toEqual([
      "setting-section:admin",
    ]);

    // Flag off: the modal hides admin sections, so search must too.
    const hidden = rankSettingsResults(
      "admin",
      t,
      { ...noLoginGates, showSettingsWhenNoLogin: false },
      vi.fn(),
    );
    expect(hidden).toEqual([]);

    // Admins keep admin sections regardless of the flag.
    const admin = rankSettingsResults(
      "admin",
      t,
      { isAdmin: true, loginEnabled: true, showSettingsWhenNoLogin: false },
      vi.fn(),
    );
    expect(admin.map((result) => result.key)).toEqual([
      "setting-section:admin",
    ]);
  });

  it("leaves tools kept out of the tool list out of search", () => {
    const registry = {
      automate: { name: "Automate", component: vi.fn() },
    } as unknown as Parameters<typeof rankToolResults>[0];
    const keys = () =>
      rankToolResults(registry, "automate", vi.fn()).map((r) => r.key);
    expect(keys()).toEqual(["tool:automate"]);
    registry.automate!.hiddenFromToolList = true;
    expect(keys()).toEqual([]);
  });

  it("hides account-bound settings from anonymous sessions", () => {
    const anonymous = rankSettingsResults(
      "team",
      t,
      { isAdmin: false, loginEnabled: true, isAnonymous: true },
      vi.fn(),
    );
    expect(anonymous).toEqual([]);

    const signedIn = rankSettingsResults(
      "team",
      t,
      { isAdmin: false, loginEnabled: true, isAnonymous: false },
      vi.fn(),
    );
    expect(signedIn.map((result) => result.key)).toEqual([
      "setting-section:teams",
    ]);

    // Hosts that omit the flag (portal, always signed-in) keep the section.
    const flagless = rankSettingsResults(
      "team",
      t,
      { isAdmin: false, loginEnabled: true },
      vi.fn(),
    );
    expect(flagless.map((result) => result.key)).toEqual([
      "setting-section:teams",
    ]);
  });

  it("keeps the Processor group closed until gates resolve, then opens it for single-user mode", () => {
    const selectEntry = vi.fn();

    expect(rankProcessorResults("members", t, null, selectEntry)).toEqual([]);

    const results = rankProcessorResults(
      "members",
      t,
      {
        isAdmin: false,
        loginEnabled: false,
      },
      selectEntry,
    );

    expect(results.map((result) => result.key)).toEqual(["processor:users"]);

    void results[0]?.onSelect();
    expect(selectEntry).toHaveBeenCalledWith(
      expect.objectContaining({ id: "users", path: "/users" }),
    );
  });

  it("opens the Processor group for a user with explicit portal access", () => {
    const results = rankProcessorResults(
      "members",
      t,
      {
        isAdmin: false,
        loginEnabled: true,
        portalAccessible: true,
      },
      vi.fn(),
    );

    expect(results.map((result) => result.key)).toEqual(["processor:users"]);
  });

  it("finds tools by inner-UI content when direct name or synonyms do not match", () => {
    const mockRegistry = {
      replaceColor: {
        name: "Replace & Invert Color",
        description: "Replace or invert colors in PDF documents",
        synonyms: ["invert", "swap colors"],
        component: (() => null) as unknown as React.ComponentType,
      },
      split: {
        name: "Split",
        description: "Divide PDF into multiple documents",
        synonyms: ["divide", "pages"],
        component: (() => null) as unknown as React.ComponentType,
      },
    } as unknown as Parameters<typeof rankToolResults>[0];

    const mockT = ((key: string) => {
      if (key === "replaceColor") {
        return {
          options: {
            cmyk: "Convert to CMYK",
          },
          tooltip: {
            cmyk: {
              text: "Convert the PDF from RGB color space to CMYK color space, optimized for professional printing.",
            },
          },
        };
      }
      return {};
    }) as unknown as TFunction;

    const openTool = vi.fn();
    const results = rankToolResults(mockRegistry, "CMYK", openTool, 10, mockT);

    expect(results.some((r) => r.key === "tool-content:replaceColor")).toBe(
      true,
    );
    const cmykResult = results.find(
      (r) => r.key === "tool-content:replaceColor",
    );
    expect(cmykResult?.title).toBe("Replace & Invert Color");
    expect(cmykResult?.subtitle).toContain("Convert to CMYK");

    cmykResult?.onSelect();
    expect(openTool).toHaveBeenCalledWith("replaceColor");
  });
});
