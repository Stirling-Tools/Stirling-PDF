import { useEffect, useRef } from "react";

// Counted from import, before any component mounts. A child's mount effect runs
// before its parent's, so a sign-in page that stores the token and dispatches
// on mount (the OAuth/SAML callback) fires before a provider above it listens.
let jwtEvents = 0;
if (typeof window !== "undefined") {
  window.addEventListener("jwt-available", () => {
    jwtEvents += 1;
  });
}

/**
 * Core implementation: sets up the jwt-available event listener for OSS JWT auth,
 * and detects auth pages where config fetch should be skipped.
 */
export function useJwtConfigSync(fetchConfig: (force?: boolean) => void): {
  isAuthPage: boolean;
} {
  const currentPath = window.location.pathname;
  const isAuthPage =
    currentPath.includes("/login") ||
    currentPath.includes("/signup") ||
    currentPath.includes("/auth/callback") ||
    currentPath.includes("/invite/");

  const seen = useRef(jwtEvents);

  useEffect(() => {
    const handleJwtAvailable = () => {
      seen.current = jwtEvents;
      console.debug("[AppConfig] JWT available event - refetching config");
      fetchConfig(true);
    };

    window.addEventListener("jwt-available", handleJwtAvailable);
    if (seen.current !== jwtEvents) handleJwtAvailable();
    return () =>
      window.removeEventListener("jwt-available", handleJwtAvailable);
  }, [fetchConfig]);

  return { isAuthPage };
}
