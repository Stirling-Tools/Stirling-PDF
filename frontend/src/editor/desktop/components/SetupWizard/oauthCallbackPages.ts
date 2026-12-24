import type { TFunction } from "i18next";
import { buildOAuthCallbackHtml } from "@editor/utils/oauthCallbackHtml";

/** The pages the native callback server shows in the system browser after sign-in. */
export function oauthCallbackPages(t: TFunction) {
  return {
    successHtml: buildOAuthCallbackHtml({
      title: t("oauth.success.title", "Authentication Successful"),
      message: t(
        "oauth.success.message",
        "You can close this window and return to Stirling PDF.",
      ),
      isError: false,
    }),
    errorHtml: buildOAuthCallbackHtml({
      title: t("oauth.error.title", "Authentication Failed"),
      message: t(
        "oauth.error.message",
        "Authentication was not successful. You can close this window and try again.",
      ),
      isError: true,
      errorPlaceholder: true, // {error} will be replaced by Rust
    }),
  };
}
