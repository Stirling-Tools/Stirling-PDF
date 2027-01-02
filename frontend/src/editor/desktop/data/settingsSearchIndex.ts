import {
  SETTINGS_SEARCH_INDEX as CORE_SETTINGS_SEARCH_INDEX,
  type SettingsSearchEntry,
} from "@editor-core/data/settingsSearchIndex";

const DESKTOP_LICENSES_ENTRY: SettingsSearchEntry = {
  section: "about",
  anchor: "desktopThirdPartyLicenses",
  labelKey: "settings.licenses.desktopLabel",
  labelFallback: "Desktop Licenses",
  keywords: [
    "licence",
    "license",
    "attribution",
    "dependencies",
    "open source",
    "rust",
    "cargo",
    "desktop",
  ],
};

const desktopEntryIndex = CORE_SETTINGS_SEARCH_INDEX.findIndex(
  (entry) =>
    entry.section === "about" && entry.anchor === "backendThirdPartyLicenses",
);

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  ...CORE_SETTINGS_SEARCH_INDEX.slice(0, desktopEntryIndex + 1),
  DESKTOP_LICENSES_ENTRY,
  ...CORE_SETTINGS_SEARCH_INDEX.slice(desktopEntryIndex + 1),
];
