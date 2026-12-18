// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { TFunction } from "i18next";
import { useAccountMenuShortcuts } from "@editor/components/shared/quickNav/useAccountMenuShortcuts";
import { createSaasConfigNavSections } from "@editor/components/shared/config/saasConfigNavSections";
import { buildPortalSettingsSections } from "@editor/components/settings/portalSettingsNav";

const auth = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  isAnonymous: false,
}));
vi.mock("@editor/auth/UseSession", () => ({ useAuth: () => auth }));

const t = ((_key: string, fallback: string) => fallback) as TFunction<
  "translation",
  undefined
>;

function shortcutIds() {
  return renderHook(() => useAccountMenuShortcuts()).result.current.map(
    (s) => s.id,
  );
}

describe("SaaS account menu shortcuts", () => {
  beforeEach(() => {
    auth.user = { id: "u1" };
    auth.isAnonymous = false;
  });

  it("offers users, billing and keys to any signed-in user", () => {
    expect(shortcutIds()).toEqual(["users", "billing", "api-keys"]);
  });

  it("offers a guest only their own preferences", () => {
    auth.isAnonymous = true;
    expect(shortcutIds()).toEqual(["appearance", "hotkeys"]);
  });

  it("points every shortcut at a section the SaaS settings page really has", () => {
    // The page's own sections plus the processor's, as useSettingsNav merges them.
    const keys = new Set(
      [
        ...createSaasConfigNavSections(() => null, vi.fn(), { t }),
        ...buildPortalSettingsSections(t, {
          includeAccountLink: false,
          includeApiKeys: false,
        }),
      ]
        .flatMap((s) => s.items)
        .map((i) => i.key as string),
    );
    const { result } = renderHook(() => useAccountMenuShortcuts());
    for (const shortcut of result.current) {
      const section = shortcut.to.match(/^\/settings\/([^#/]+)/)?.[1];
      expect(keys, shortcut.to).toContain(section);
    }
  });
});
