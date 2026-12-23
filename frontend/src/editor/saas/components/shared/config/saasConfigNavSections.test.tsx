// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { type TFunction } from "i18next";
import { createSaasConfigNavSections } from "@editor/components/shared/config/saasConfigNavSections";
import PreferencesSection, {
  type PreferencesSectionProps,
} from "@editor-core/components/shared/config/configSections/preferences/PreferencesSection";

// Passthrough i18n stub: return the provided fallback (2nd arg) or the key.
const t = ((key: string, fallback?: string) =>
  fallback ?? key) as unknown as TFunction<"translation", undefined>;

const Overview = () => null;

type Sections = ReturnType<typeof createSaasConfigNavSections>;

function itemKeys(sections: Sections): string[] {
  return sections.flatMap((s) => s.items.map((i) => i.key));
}

// Admin AI settings pages exist only in the self-hosted proprietary flavor; this locks in that
// the AI group can never leak into the SaaS nav (fails loudly if wired into the SaaS cascade).
describe("saasConfigNavSections", () => {
  // The four AI rows merged into one; the old keys stay listed so this still
  // fails if an older nav is ever wired back in.
  const AI_ITEM_KEYS = [
    "adminAi",
    "adminAiGeneral",
    "adminAiModels",
    "adminAiDocuments",
    "adminAiLimits",
  ];

  it("never exposes the admin AI settings group or its pages", () => {
    const sections = createSaasConfigNavSections(Overview, () => {}, { t });

    const keys = itemKeys(sections);
    for (const aiKey of AI_ITEM_KEYS) {
      expect(keys).not.toContain(aiKey);
    }
    expect(sections.map((s) => s.title)).not.toContain("AI");
  });

  it("renders Preferences as the one shared page, shortcuts included", () => {
    const sections = createSaasConfigNavSections(Overview, () => {}, { t });

    const preferences = sections.filter((s) => s.id === "preferences");
    expect(preferences).toHaveLength(1);
    expect(preferences[0].items.map((i) => i.key)).toEqual(["general"]);
    expect(itemKeys(sections)).not.toContain("hotkeys");

    const page = preferences[0].items[0]
      .component as ReactElement<PreferencesSectionProps>;
    expect(page.type).toBe(PreferencesSection);
    expect(page.props.hideAdminBanner).toBe(true);
    expect(page.props.hideUpdateSection).toBe(true);
  });

  it("keeps the SaaS account, developer and help sections", () => {
    const keys = itemKeys(
      createSaasConfigNavSections(Overview, () => {}, { t }),
    );
    for (const key of [
      "overview",
      "security",
      "api-keys",
      "mcp",
      "help",
      "legal",
    ]) {
      expect(keys).toContain(key);
    }
  });

  // The workspace pages are the processor's, merged in by useSettingsNav, so
  // this factory must not carry a second Users or billing page of its own.
  it("leaves Users and billing to the processor", () => {
    const keys = itemKeys(
      createSaasConfigNavSections(Overview, () => {}, { t }),
    );
    for (const key of ["users", "plan", "billing"]) {
      expect(keys).not.toContain(key);
    }
  });
});
