// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import GeneralSection from "@editor/components/shared/config/configSections/GeneralSection";
import { SoftwareUpdatesCard } from "@editor/components/shared/config/configSections/preferences/SoftwareUpdatesCard";
import type { PreferencesSectionProps } from "@editor/components/shared/config/configSections/preferences/PreferencesSection";
import {
  desktopUpdateService,
  type UpdateModeInfo,
} from "@editor/services/desktopUpdateService";
import { updateService } from "@editor/services/updateService";

const { checkTauriUpdate } = vi.hoisted(() => ({
  checkTauriUpdate: vi.fn().mockResolvedValue(false),
}));

vi.mock("@editor/hooks/useDesktopInstall", () => ({
  useDesktopInstall: () => ({
    state: "idle",
    progress: null,
    errorMessage: null,
    tauriInstallReady: false,
    canInstall: null,
    actions: { startInstall: vi.fn(), restartApp: vi.fn() },
    checkTauriUpdate,
  }),
}));
vi.mock("@editor/services/desktopUpdateService", () => ({
  desktopUpdateService: {
    getUpdateModeInfo: vi.fn(),
    setUpdateMode: vi.fn(),
  },
}));
vi.mock(
  "@editor-core/components/shared/config/configSections/preferences/PreferencesSection",
  () => ({
    default: ({
      hideUpdateSection,
      desktopInstall,
      desktopUpdateMode,
    }: PreferencesSectionProps) =>
      hideUpdateSection ? null : (
        <SoftwareUpdatesCard
          desktopInstall={desktopInstall}
          desktopUpdateMode={desktopUpdateMode}
        />
      ),
  }),
);
vi.mock(
  "@editor/components/shared/config/configSections/DefaultAppSettings",
  () => ({
    DefaultAppSettings: () => null,
  }),
);
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { appVersion: "3.0.1" } }),
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn().mockResolvedValue("3.0.1"),
}));
vi.mock("@editor/hooks/useSaaSMode", () => ({ useSaaSMode: () => true }));
vi.mock("@editor/components/shared/UpdateModal", () => ({
  default: () => null,
}));
vi.mock("@editor/ui/Icon", () => ({ Icon: () => null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

function renderSection() {
  return render(
    <MantineProvider>
      <GeneralSection />
    </MantineProvider>,
  );
}

describe("desktop GeneralSection update policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(updateService, "getUpdateSummary").mockResolvedValue({
      latest_version: "3.0.2",
      max_priority: "normal",
      any_breaking: false,
    });
  });

  it("shows the version but checks nothing when updates are managed-disabled", async () => {
    let resolvePolicy!: (info: UpdateModeInfo) => void;
    vi.mocked(desktopUpdateService.getUpdateModeInfo).mockReturnValue(
      new Promise<UpdateModeInfo>((resolve) => {
        resolvePolicy = resolve;
      }),
    );

    renderSection();

    expect(
      screen.queryByRole("button", { name: "Check for Updates" }),
    ).not.toBeInTheDocument();
    expect(updateService.getUpdateSummary).not.toHaveBeenCalled();
    expect(checkTauriUpdate).not.toHaveBeenCalled();

    await act(async () => {
      resolvePolicy({ mode: "disabled", locked: true });
    });

    // An administrator who turned updates off still needs to see what is installed.
    expect(await screen.findByText("3.0.1")).toBeInTheDocument();
    expect(screen.getByLabelText("Update behavior")).toBeDisabled();
    expect(screen.getByText("View version information")).toBeInTheDocument();
    expect(
      screen.queryByText("Check for updates and view version information"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Check for Updates" }),
    ).not.toBeInTheDocument();
    expect(updateService.getUpdateSummary).not.toHaveBeenCalled();
    expect(checkTauriUpdate).not.toHaveBeenCalled();
  });

  it.each<UpdateModeInfo>([
    { mode: "prompt", locked: false },
    { mode: "auto", locked: true },
    { mode: "disabled", locked: false },
  ])(
    "shows settings after $mode / locked=$locked policy loads",
    async (info) => {
      vi.mocked(desktopUpdateService.getUpdateModeInfo).mockResolvedValue(info);

      renderSection();

      expect(await screen.findByText("3.0.2")).toBeInTheDocument();
      expect(updateService.getUpdateSummary).toHaveBeenCalled();
      const control = screen.getByLabelText("Update behavior");
      if (info.locked) expect(control).toBeDisabled();
      else expect(control).toBeEnabled();

      await waitFor(() => {
        if (info.mode === "disabled")
          expect(checkTauriUpdate).not.toHaveBeenCalled();
        else expect(checkTauriUpdate).toHaveBeenCalledOnce();
      });
    },
  );
});
