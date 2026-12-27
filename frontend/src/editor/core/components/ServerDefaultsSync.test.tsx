// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PlatformProviders } from "@editor/components/PlatformProviders";
import { EditorDefaultsCard } from "@editor/components/shared/config/configSections/preferences/EditorDefaultsCard";
import { usePreferences } from "@editor/contexts/PreferencesContext";
import { preferencesService } from "@editor/services/preferencesService";
import type { AppConfig } from "@editor/types/appConfig";

const STORAGE_KEY = "stirlingpdf_preferences";

function Probe() {
  const { preferences } = usePreferences();
  return (
    <output
      data-testid="prefs"
      data-tools={String(preferences.hideUnavailableTools)}
      data-conversions={String(preferences.hideUnavailableConversions)}
    />
  );
}

function renderWithServer(config: AppConfig) {
  render(
    <PlatformProviders
      appConfigProviderProps={{
        initialConfig: config,
        bootstrapMode: "non-blocking",
        autoFetch: false,
      }}
    >
      <Probe />
      <EditorDefaultsCard />
    </PlatformProviders>,
  );
  return screen.getByTestId("prefs");
}

// The test i18n answers with keys.
const toolsSwitch = () =>
  screen.getByRole("switch", {
    name: /settings\.general\.hideUnavailableTools/,
  });

describe("hide unavailable tools policy", () => {
  beforeEach(() => {
    localStorage.clear();
    preferencesService.clearServerDefaults();
  });

  it("hides unavailable tools for a user who turned hiding off", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        hideUnavailableTools: false,
        hideUnavailableConversions: false,
      }),
    );

    const prefs = renderWithServer({
      defaultHideUnavailableTools: true,
      defaultHideUnavailableConversions: true,
    });

    await waitFor(() => {
      expect(prefs).toHaveAttribute("data-tools", "true");
      expect(prefs).toHaveAttribute("data-conversions", "true");
    });
    expect(toolsSwitch()).toBeChecked();
    expect(toolsSwitch()).toBeDisabled();
    expect(screen.getAllByText("settings.general.managedByAdmin")).toHaveLength(
      2,
    );
    // The user's own choice survives, for when the policy is lifted.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({
      hideUnavailableTools: false,
      hideUnavailableConversions: false,
    });
  });

  it("leaves the choice to each user while the policy is off", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ hideUnavailableTools: true }),
    );

    const prefs = renderWithServer({
      defaultHideUnavailableTools: false,
      defaultHideUnavailableConversions: false,
    });

    await waitFor(() => expect(toolsSwitch()).toBeEnabled());
    expect(prefs).toHaveAttribute("data-tools", "true");
    expect(prefs).toHaveAttribute("data-conversions", "false");
    expect(screen.queryByText("settings.general.managedByAdmin")).toBeNull();
  });

  it("ignores a stand-in config that is not the server's answer", () => {
    render(
      <PlatformProviders
        appConfigProviderProps={{
          initialConfig: { defaultHideUnavailableTools: true },
          bootstrapMode: "non-blocking",
          // Fetching on means the seed is a placeholder until the server answers.
          autoFetch: true,
        }}
      >
        <Probe />
      </PlatformProviders>,
    );

    expect(screen.getByTestId("prefs")).toHaveAttribute("data-tools", "false");
  });
});

describe("preferencesService enforced values", () => {
  beforeEach(() => {
    localStorage.clear();
    preferencesService.clearServerDefaults();
  });

  it("puts an enforced value over the stored choice and restores it when lifted", () => {
    preferencesService.setPreference("hideUnavailableTools", false);

    preferencesService.setServerDefaults({}, { hideUnavailableTools: true });
    expect(preferencesService.isEnforced("hideUnavailableTools")).toBe(true);
    expect(preferencesService.getPreference("hideUnavailableTools")).toBe(true);
    expect(preferencesService.getAllPreferences().hideUnavailableTools).toBe(
      true,
    );

    preferencesService.setServerDefaults({});
    expect(preferencesService.isEnforced("hideUnavailableTools")).toBe(false);
    expect(preferencesService.getPreference("hideUnavailableTools")).toBe(
      false,
    );
  });
});
