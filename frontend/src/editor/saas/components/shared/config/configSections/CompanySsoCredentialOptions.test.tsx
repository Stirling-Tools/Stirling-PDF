// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import ApiKeys from "@editor/components/shared/config/configSections/ApiKeys";
import McpSection from "@editor/components/shared/config/configSections/McpSection";
import { ApiKeysTab } from "@processor/components/infrastructure/ApiKeysTab";

const { state, post, fetchApiKeys, createApiKey } = vi.hoisted(() => ({
  state: { managed: false, loading: false, known: true, anonymous: false },
  post: vi.fn(),
  fetchApiKeys: vi.fn(),
  createApiKey: vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) =>
      typeof fallback === "string" ? fallback : key,
  }),
}));
vi.mock("@editor/auth/UseSession", () => ({
  useAuth: () => ({
    user: { id: "owner", is_anonymous: state.anonymous },
    session: { access_token: "test" },
    loading: false,
  }),
}));
vi.mock("@editor/auth/supabase", () => ({
  isUserAnonymous: (user: { is_anonymous: boolean }) => user.is_anonymous,
}));
vi.mock("@editor/contexts/SaaSTeamContext", () => ({
  useSaaSTeam: () => ({
    currentTeam: state.known ? { companySsoRequired: state.managed } : null,
    loading: state.loading,
    refreshTeams: vi.fn(),
  }),
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { baseUrl: "http://localhost:8080" } }),
}));
vi.mock("@editor/services/apiClient", () => ({ default: { post } }));
vi.mock("@processor/api/infrastructure", () => ({
  fetchApiKeys,
  createApiKey,
  revokeApiKey: vi.fn(),
}));

beforeEach(() => {
  Object.assign(state, {
    managed: false,
    loading: false,
    known: true,
    anonymous: false,
  });
  vi.clearAllMocks();
  post.mockResolvedValue({ data: "test-key" });
  fetchApiKeys.mockResolvedValue({ keys: [] });
});

describe.each([
  ["legacy", ApiKeys],
  ["processor", ApiKeysTab],
] as const)("SAML-04 %s personal keys", (_name, Component) => {
  it.each(["managed", "loading", "unknown"])(
    "does not fetch or create credentials while %s",
    (condition) => {
      state.managed = condition === "managed";
      state.loading = condition === "loading";
      state.known = condition !== "unknown";
      render(
        <MantineProvider>
          <Component />
        </MantineProvider>,
      );
      expect(post).not.toHaveBeenCalled();
      expect(fetchApiKeys).not.toHaveBeenCalled();
      expect(createApiKey).not.toHaveBeenCalled();
      if (state.managed)
        expect(
          screen.getByText("Personal API keys are unavailable"),
        ).toBeVisible();
    },
  );

  it("keeps the existing key interface for unmanaged accounts", async () => {
    render(
      <MantineProvider>
        <Component />
      </MantineProvider>,
    );
    await waitFor(() =>
      expect(
        post.mock.calls.length + fetchApiKeys.mock.calls.length,
      ).toBeGreaterThan(0),
    );
    expect(screen.queryByText("Personal API keys are unavailable")).toBeNull();
  });
});

it("SAML-04 replaces managed MCP client snippets with the sign-in limitation", () => {
  state.managed = true;
  render(
    <MantineProvider>
      <McpSection />
    </MantineProvider>,
  );
  expect(screen.getByText("Company sign-in is required")).toBeVisible();
  expect(screen.queryByText("Connect your AI assistant")).toBeNull();
  expect(screen.queryByRole("button", { name: "View API keys" })).toBeNull();
});

it("keeps MCP setup for unmanaged accounts", () => {
  render(
    <MantineProvider>
      <McpSection />
    </MantineProvider>,
  );
  expect(screen.getByText("Connect your AI assistant")).toBeVisible();
});

it("keeps the guest notice without loading keys", () => {
  state.anonymous = true;
  state.known = false;
  render(
    <MantineProvider>
      <ApiKeys />
    </MantineProvider>,
  );
  expect(screen.getByText(/Guest users do not receive API keys/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});
