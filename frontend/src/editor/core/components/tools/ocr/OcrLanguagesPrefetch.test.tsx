// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OcrLanguagesPrefetch } from "@editor/components/tools/ocr/OcrLanguagesPrefetch";
import apiClient from "@editor/services/apiClient";

vi.mock("@editor/services/apiClient", () => ({ default: { get: vi.fn() } }));
const state = vi.hoisted(() => ({
  enableLogin: true,
  auth: { user: null as { id: string } | null, loading: false },
}));
vi.mock("@editor/auth/UseSession", () => ({ useAuth: () => state.auth }));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({
    config: { enableLogin: state.enableLogin },
    configFromServer: true,
  }),
}));
vi.mock("@editor/hooks/useEndpointConfig", () => ({
  useMultipleEndpointsEnabled: () => ({ endpointStatus: { "ocr-pdf": true } }),
}));
const get = vi.mocked(apiClient.get);

async function requestsMade(): Promise<number> {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OcrLanguagesPrefetch />
    </QueryClientProvider>,
  );
  await act(async () => {});
  return get.mock.calls.length;
}

describe("OcrLanguagesPrefetch", () => {
  beforeEach(() => {
    get.mockReset().mockResolvedValue({ data: { languages: ["eng"] } });
  });

  it.each([
    { when: "signed out", enableLogin: true, user: null, asks: 0 },
    { when: "the session is loading", loading: true, asks: 0 },
    { when: "signed in", asks: 1 },
    { when: "login is off", enableLogin: false, user: null, asks: 1 },
  ])(
    "asks $asks times when $when",
    async ({
      enableLogin = true,
      user = { id: "u1" },
      loading = false,
      asks,
    }) => {
      Object.assign(state, { enableLogin, auth: { user, loading } });
      expect(await requestsMade()).toBe(asks);
    },
  );
});
