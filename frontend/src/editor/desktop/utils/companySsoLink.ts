/** Returns the connection ID in a pasted company sign-in link, or null if it is not one. */
export function companySsoLinkConnection(value: string): string | null {
  let link: URL;
  try {
    link = new URL(value.trim());
  } catch {
    return null;
  }
  const id = link.searchParams.get("connection") ?? "";
  return /\/company-sso\/?$/.test(link.pathname) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
    ? id.toLowerCase()
    : null;
}
