// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import apiClient from "@editor/services/apiClient";
import { useSignatureLogo } from "@editor/hooks/tools/certSign/useSignatureLogo";
import { forgetSignatureLogo } from "@editor/services/signatureLogoService";
import { rememberDecodedImage } from "@editor/utils/decodedImages";

const health = vi.hoisted(() => ({ isOnline: false }));
vi.mock("@editor/hooks/useBackendHealth", () => ({
  useBackendHealth: () => health,
}));
vi.mock("@editor/services/apiClient", () => ({ default: { get: vi.fn() } }));

beforeEach(() => {
  health.isOnline = false;
  forgetSignatureLogo();
  vi.mocked(apiClient.get).mockReset();
});

test("loads the logo once the backend comes up after the tool opened", async () => {
  const blob = new Blob(["logo"], { type: "image/png" });
  const image = new Image();
  rememberDecodedImage(blob, image);
  vi.mocked(apiClient.get)
    .mockRejectedValueOnce(new Error("backend not ready"))
    .mockResolvedValue({ data: blob, headers: {} });

  const { result, rerender } = renderHook(() => useSignatureLogo());
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(1));
  expect(result.current).toBeNull();

  health.isOnline = true;
  rerender();
  await waitFor(() => expect(result.current).toEqual({ image, custom: false }));
  expect(apiClient.get).toHaveBeenCalledTimes(2);
});
