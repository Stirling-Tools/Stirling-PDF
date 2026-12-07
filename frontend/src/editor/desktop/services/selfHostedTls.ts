import { connectionModeService } from "@editor/services/connectionModeService";

/**
 * Whether a request to `url` may skip certificate checks: only one to the self-hosted
 * server the user connected to, which may present a self-signed, incomplete or
 * mismatched certificate. Stirling Cloud and every other host is always verified.
 */
export async function acceptsInvalidCertificates(
  url: string,
): Promise<boolean> {
  const config = await connectionModeService
    .getCurrentConfig()
    .catch(() => null);
  const server =
    config?.mode === "selfhosted" ? config.server_config?.url : undefined;
  if (!server) return false;
  try {
    return new URL(url).origin === new URL(server).origin;
  } catch {
    return false;
  }
}
