import { describe, expect, it } from "vitest";
import i18next from "i18next";
import { fillMissingPluralForms } from "@editor/i18n/tomlBackend";

describe("fillMissingPluralForms", () => {
  it("copies _other into the plural forms the language needs", () => {
    const tree = {
      score: { pages_one: "صفحة", pages_other: "صفحات" },
    };
    fillMissingPluralForms(tree, "ar-AR");
    expect(tree.score).toEqual({
      pages_zero: "صفحات",
      pages_one: "صفحة",
      pages_two: "صفحات",
      pages_few: "صفحات",
      pages_many: "صفحات",
      pages_other: "صفحات",
    });
  });

  it("keeps forms the file already has", () => {
    const tree = {
      pages_one: "страница",
      pages_few: "страницы",
      pages_other: "страниц",
    };
    fillMissingPluralForms(tree, "ru-RU");
    expect(tree).toMatchObject({
      pages_few: "страницы",
      pages_many: "страниц",
    });
  });

  it("keeps i18next in the language for every count", async () => {
    const ar = { pages_one: "{{count}} صفحة", pages_other: "{{count}} صفحات" };
    fillMissingPluralForms(ar, "ar-AR");
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: "ar-AR",
      fallbackLng: "en-US",
      resources: {
        "ar-AR": { translation: ar },
        "en-US": {
          translation: {
            pages_one: "{{count}} page",
            pages_other: "{{count}} pages",
          },
        },
      },
    });
    expect(
      [0, 1, 2, 6, 11, 100].map((count) => i18n.t("pages", { count })),
    ).toEqual([
      "0 صفحات",
      "1 صفحة",
      "2 صفحات",
      "6 صفحات",
      "11 صفحات",
      "100 صفحات",
    ]);
  });
});
