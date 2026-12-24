// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const state = vi.hoisted(() => ({
  admin: true,
  login: true,
  owner: true,
  loading: false,
  portal: true,
  roster: true,
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({
    config: { isAdmin: state.admin, enableLogin: state.login },
  }),
}));
vi.mock("@editor/auth/context", () => ({
  useAuth: () => ({
    isAdmin: state.admin,
    user: { orgOwner: state.owner },
    loading: state.loading,
  }),
}));
vi.mock("@editor/hooks/usePortalAccess", () => ({
  usePortalAccessState: () => ({ granted: state.portal, settled: true }),
}));
vi.mock("@editor/hooks/useRosterAvailable", () => ({
  useRosterAvailable: () => state.roster,
}));
vi.mock("@editor-core/components/settings/useSettingsNav", () => ({
  useSettingsNav: () => ({
    sections: [
      {
        id: "workspace",
        title: "Workspace",
        items: [
          { key: "plan", label: "Plan", component: null },
          { key: "adminPlan", label: "Legacy plan", component: null },
        ],
      },
      {
        id: "monitoring",
        title: "Monitoring",
        items: [
          { key: "adminUsage", label: "Usage Analytics", component: null },
        ],
      },
    ],
    aliases: {},
  }),
}));
vi.mock("@editor/routes/hasPortal", () => ({ HAS_PORTAL: true }));

import { useSettingsNav } from "@editor/components/settings/useSettingsNav";

describe("self-hosted owner settings", () => {
  beforeEach(() => {
    state.admin = true;
    state.login = true;
    state.owner = true;
    state.loading = false;
    state.portal = true;
    state.roster = true;
  });

  it.each([false, true])(
    "keeps operational analytics for admins with ownership=%s",
    (owner) => {
      state.owner = owner;
      const { result } = renderHook(() => useSettingsNav(vi.fn()));
      const keys = result.current.sections.flatMap((section) =>
        section.items.map((item) => item.key),
      );
      expect(keys).toContain("adminUsage");
      expect(keys).toContain("users");
      expect(keys.includes("billing")).toBe(owner);
      expect(keys.includes("account-link")).toBe(owner);
      expect(keys).not.toContain("adminPlan");
      expect(keys).not.toContain("plan");
      expect(result.current.aliases?.plan).toBe(owner ? "billing" : undefined);
      expect(result.current.aliases?.adminPlan).toBe(
        owner ? "billing" : undefined,
      );
    },
  );

  it("updates the available URL targets when ownership transfers", () => {
    const { result, rerender } = renderHook(() => useSettingsNav(vi.fn()));
    const keys = () =>
      result.current.sections.flatMap((section) =>
        section.items.map((item) => item.key),
      );
    expect(keys()).toContain("billing");
    expect(result.current.aliases?.plan).toBe("billing");
    state.owner = false;
    rerender();
    expect(result.current.aliases?.plan).toBeUndefined();
    expect(result.current.aliases?.adminPlan).toBeUndefined();
    expect(keys()).not.toContain("billing");
    expect(keys()).not.toContain("account-link");
    expect(keys()).not.toContain("adminPlan");
    expect(keys()).toContain("adminUsage");
    state.owner = true;
    rerender();
    expect(keys()).toContain("billing");
    expect(keys()).toContain("account-link");
  });

  it.each([false, true])(
    "retires the legacy Plan URL without processor sections for ownership=%s",
    (owner) => {
      state.owner = owner;
      state.portal = false;
      state.roster = false;
      const { result } = renderHook(() => useSettingsNav(vi.fn()));
      const keys = result.current.sections.flatMap((section) =>
        section.items.map((item) => item.key),
      );
      expect(keys).not.toContain("adminPlan");
      expect(keys).toContain("adminUsage");
      expect(keys).not.toContain("billing");
    },
  );

  it("waits for ownership to settle before resolving a settings bookmark", () => {
    state.loading = true;
    const { result } = renderHook(() => useSettingsNav(vi.fn()));
    expect(result.current.pending).toBe(true);
    expect(
      result.current.sections
        .flatMap((section) => section.items)
        .some((item) =>
          ["users", "billing", "adminPlan", "plan"].includes(item.key),
        ),
    ).toBe(false);
  });
  it.each([false, true])(
    "hides the roster for non-admins with processor access=%s",
    (portal) => {
      state.admin = false;
      state.owner = false;
      state.portal = portal;
      const { result } = renderHook(() => useSettingsNav(vi.fn()));
      const keys = result.current.sections.flatMap((section) =>
        section.items.map((item) => item.key),
      );
      expect(keys).not.toContain("users");
      expect(result.current.aliases?.people).toBeUndefined();
      expect(result.current.aliases?.teams).toBeUndefined();
      expect(keys).not.toContain("billing");
      expect(keys).not.toContain("storage");
    },
  );

  it("does not advertise the roster when login is disabled", () => {
    state.login = false;
    const { result } = renderHook(() => useSettingsNav(vi.fn()));
    expect(
      result.current.sections.flatMap((section) =>
        section.items.map((item) => item.key),
      ),
    ).not.toContain("users");
  });
});
