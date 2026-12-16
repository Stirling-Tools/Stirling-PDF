import { absoluteWithBasePath } from "@editor/constants/app";
import { companyAuth, companySsoRequest } from "@editor/services/companySso";

/** A setup test is bound to the current tab and must never replace the leader's app session. */
export async function startCompanySignIn(
  connectionId: string,
  purpose: "login" | "connect" | "setup",
  accessToken?: string,
) {
  if (purpose !== "login" && !accessToken)
    throw new Error("Sign in to Stirling to continue.");
  const { attempt, providerId } = await companySsoRequest<{
    attempt: string;
    providerId: string;
  }>("start", accessToken, { connectionId });
  const params = new URLSearchParams({ connection: connectionId });
  if (purpose !== "login") params.set(purpose, "1");
  sessionStorage.setItem("company-sso-attempt", attempt);
  sessionStorage.setItem("company-sso-connection", connectionId);
  if (purpose === "setup") sessionStorage.setItem("company-sso-setup", attempt);
  else sessionStorage.removeItem("company-sso-setup");
  const { data, error } = await companyAuth.auth.signInWithSSO({
    providerId,
    options: {
      skipBrowserRedirect: true,
      redirectTo: absoluteWithBasePath(`/company-sso?${params}`),
    },
  });
  if (error) throw error;
  if (!data?.url)
    throw new Error("The identity provider did not return a sign-in URL.");
  window.location.assign(data.url);
}
