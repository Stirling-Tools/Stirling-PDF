import { authService } from "@editor/services/authService";
import { connectionModeService } from "@editor/services/connectionModeService";

/**
 * Returns a device locked to company SSO to its sign-in screen when the server stops accepting
 * the session, for example after the member is removed. Other devices keep their session.
 */
export function reportCompanySsoRequired(
  status: number | undefined,
  body: unknown,
): void {
  if (
    status !== 403 ||
    !body ||
    typeof body !== "object" ||
    !("code" in body) ||
    body.code !== "COMPANY_SSO_REQUIRED"
  )
    return;
  void connectionModeService.getCurrentConfig().then((config) => {
    if (config.company_sso_connection) return authService.localClearAuth();
  });
}
