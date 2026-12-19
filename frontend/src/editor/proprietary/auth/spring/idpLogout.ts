// IdP logout URL from the last backend sign-out. SSO users must be navigated there (not fetched)
// so the identity provider ends its own session too.
let pendingIdpLogoutUrl: string | null = null;

export function setPendingIdpLogout(url: unknown): void {
  pendingIdpLogoutUrl = isHttpUrl(url) ? url : null;
}

/** Returns the pending IdP logout URL once, then forgets it. */
export function takePendingIdpLogout(): string | null {
  const url = pendingIdpLogoutUrl;
  pendingIdpLogoutUrl = null;
  return url;
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}
