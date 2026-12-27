// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import Overview from "@editor/components/shared/config/configSections/Overview";

const { team, identity, translate, refresh, update, storage } = vi.hoisted(
  () => ({
    team: vi.fn(),
    identity: vi.fn(),
    translate: (key: string, fallback?: string) => fallback ?? key,
    refresh: vi.fn(),
    update: vi.fn(),
    storage: { upload: vi.fn(), remove: vi.fn() },
  }),
);
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: translate }) }));
vi.mock("@editor/contexts/SaaSTeamContext", () => ({ useSaaSTeam: team }));
vi.mock("@editor/services/profileIdentity", () => ({
  profileIdentity: identity,
}));
vi.mock("@editor/auth/UseSession", () => ({
  useAuth: () => ({
    user: { id: "company-auth-id", email: "member@example.com" },
    profilePictureUrl: "https://example.com/avatar.png",
    profilePictureMetadata: null,
    refreshProfilePicture: refresh,
  }),
}));
vi.mock("@editor/hooks/useAccountIdentity", () => ({
  useAccountIdentity: () => ({ displayName: "Member" }),
}));
vi.mock("@editor/auth/supabase", () => ({
  isUserAnonymous: () => false,
  supabase: { storage: { from: () => storage } },
  linkEmailIdentity: vi.fn(),
  linkOAuthIdentity: vi.fn(),
}));
vi.mock("@editor/services/avatarSyncService", () => ({
  updateProfilePictureMetadata: update,
}));
vi.mock("@editor/services/accountDeletion", () => ({
  deleteCurrentAccount: vi.fn(),
}));
vi.mock("@editor/services/userService", () => ({
  synchronizeUserUpgrade: vi.fn(),
}));
vi.mock("@editor/components/shared/config/ProfilePictureCropper", () => ({
  ProfilePictureCropper: ({
    opened,
    onCropComplete,
  }: {
    opened: boolean;
    onCropComplete: (blob: Blob) => void;
  }) =>
    opened && (
      <button onClick={() => onCropComplete(new Blob())}>Apply crop</button>
    ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  team.mockReturnValue({
    currentTeam: { companySsoManaged: true },
    loading: false,
  });
  identity.mockReset().mockResolvedValue("original-auth-id");
});

function renderOverview() {
  return render(
    <MantineProvider>
      <Overview onLogoutClick={vi.fn()} />
    </MantineProvider>,
  );
}

it("SAML-05 explains company-managed deletion instead of offering an unusable destructive action", async () => {
  renderOverview();
  expect(screen.getByText(/Your company manages this account/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Delete Account" })).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled(),
  );
});

it("SAML-05 hides deletion while team membership is unresolved", () => {
  team.mockReturnValue({ currentTeam: null, loading: true });
  identity.mockReturnValue(new Promise(() => {}));
  renderOverview();
  expect(screen.queryByRole("button", { name: "Delete Account" })).toBeNull();
});

it("SAML-02 keeps avatar actions disabled if the canonical account cannot be resolved", async () => {
  identity.mockRejectedValue(new Error("Admission lookup failed"));
  renderOverview();
  expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
  expect(
    await screen.findByText(/Your profile picture is temporarily unavailable/),
  ).toBeVisible();
});

it.each(["upload", "remove"] as const)(
  "SAML-02 refreshes the avatar and unlocks controls if metadata fails after %s",
  async (action) => {
    storage[action].mockResolvedValue({ error: null });
    update.mockRejectedValueOnce(new Error("Admission lookup failed"));
    const { container } = renderOverview();
    const remove = screen.getByRole("button", { name: "Remove" });
    await waitFor(() => expect(remove).toBeEnabled());
    if (action === "upload") {
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: {
          files: [new File(["png"], "avatar.png", { type: "image/png" })],
        },
      });
      fireEvent.click(
        await screen.findByRole("button", { name: "Apply crop" }),
      );
    } else {
      fireEvent.click(remove);
    }
    expect(
      await screen.findByText(`Failed to ${action} profile picture`),
    ).toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
    expect(remove).toBeEnabled();
    expect(screen.queryByText("Apply crop")).toBeNull();
  },
);

it("retains deletion for an ordinary account with resolved team membership", async () => {
  team.mockReturnValue({
    currentTeam: { companySsoManaged: false },
    loading: false,
  });
  renderOverview();
  expect(screen.getByRole("button", { name: "Delete Account" })).toBeEnabled();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled(),
  );
});
