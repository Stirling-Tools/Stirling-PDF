import { afterEach, describe, expect, it, vi } from "vitest";

const { getCurrentConfig } = vi.hoisted(() => ({ getCurrentConfig: vi.fn() }));

vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: { getCurrentConfig },
}));

import { acceptsInvalidCertificates } from "@editor/services/selfHostedTls";

function connectedTo(mode: string, url?: string) {
  getCurrentConfig.mockResolvedValue({
    mode,
    server_config: url ? { url } : null,
    lock_connection_mode: false,
  });
}

describe("acceptsInvalidCertificates", () => {
  afterEach(() => {
    getCurrentConfig.mockReset();
  });

  it("allows the self-hosted server's own origin", async () => {
    connectedTo("selfhosted", "https://pdf.example.com:8443/stirling");
    await expect(
      acceptsInvalidCertificates("https://pdf.example.com:8443/api/v1/info"),
    ).resolves.toBe(true);
  });

  it("verifies any other host while self-hosted", async () => {
    connectedTo("selfhosted", "https://pdf.example.com");
    await expect(
      acceptsInvalidCertificates("https://api2.stirling.com/api/v1/info"),
    ).resolves.toBe(false);
  });

  it("verifies everything on Stirling Cloud", async () => {
    connectedTo("saas", "https://pdf.example.com");
    await expect(
      acceptsInvalidCertificates("https://pdf.example.com/api/v1/info"),
    ).resolves.toBe(false);
  });

  it("verifies everything when the connection cannot be read", async () => {
    getCurrentConfig.mockRejectedValue(new Error("store unavailable"));
    await expect(
      acceptsInvalidCertificates("https://pdf.example.com/api/v1/info"),
    ).resolves.toBe(false);
  });
});
