// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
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

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OcrLanguagesPrefetch />
    </QueryClientProvider>,
  );
}

describe("OcrLanguagesPrefetch", () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: { languages: ["eng"] } });
    state.enableLogin = true;
    state.auth = { user: null, loading: false };
  });

  it("asks nothing while signed out", () => {
    show();
    expect(get).not.toHaveBeenCalled();
  });

  it("asks nothing until the session has loaded", () => {
    state.auth = { user: { id: "u1" }, loading: true };
    show();
    expect(get).not.toHaveBeenCalled();
  });

  it("loads the languages once signed in", async () => {
    state.auth = { user: { id: "u1" }, loading: false };
    show();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });

  it("loads the languages on a server without login", async () => {
    state.enableLogin = false;
    show();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  });
});
