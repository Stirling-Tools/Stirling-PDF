import { stripBasePath, withBasePath } from "@editor/constants/app";
import { rememberPendingDestination } from "@editor/services/pendingDestination";

/** Sends an enforced-company response to the local sign-in ceremony from either app surface. */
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
  const connection = "connectionId" in body ? body.connectionId : null;
  const query =
    typeof connection === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      connection,
    )
      ? `?connection=${encodeURIComponent(connection)}`
      : "";
  const { pathname, search, hash } = window.location;
  const path = stripBasePath(pathname);
  if (path && path !== "/company-sso") {
    rememberPendingDestination(`${path}${search}${hash}`);
  }
  window.location.assign(withBasePath(`/company-sso${query}`));
}
