import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import Overview from "@editor/components/shared/config/configSections/Overview";

const { team, identity, translate } = vi.hoisted(() => ({
  team: vi.fn(),
  identity: vi.fn(),
  translate: (key: string, fallback?: string) => fallback ?? key,
}));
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
  }),
}));
vi.mock("@editor/hooks/useAccountIdentity", () => ({
  useAccountIdentity: () => ({ displayName: "Member" }),
}));
vi.mock("@editor/auth/supabase", () => ({
  isUserAnonymous: () => false,
  supabase: {},
  linkEmailIdentity: vi.fn(),
  linkOAuthIdentity: vi.fn(),
}));
vi.mock("@editor/services/avatarSyncService", () => ({
  updateProfilePictureMetadata: vi.fn(),
}));
vi.mock("@editor/services/accountDeletion", () => ({
  deleteCurrentAccount: vi.fn(),
}));
vi.mock("@editor/services/userService", () => ({
  synchronizeUserUpgrade: vi.fn(),
}));
vi.mock("@editor/components/shared/config/ProfilePictureCropper", () => ({
  ProfilePictureCropper: () => null,
}));

beforeEach(() => {
  team.mockReturnValue({
    currentTeam: { companySsoRequired: true },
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

it("retains deletion for an ordinary account with resolved team membership", async () => {
  team.mockReturnValue({
    currentTeam: { companySsoRequired: false },
    loading: false,
  });
  renderOverview();
  expect(screen.getByRole("button", { name: "Delete Account" })).toBeEnabled();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled(),
  );
});
