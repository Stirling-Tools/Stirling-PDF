package stirling.software.proprietary.security.oauth2;

import java.util.Optional;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.proprietary.security.util.RedirectBaseUrl;

public final class OAuth2CallbackUrl {

    private OAuth2CallbackUrl() {}

    static String resolve(HttpServletRequest request, String redirectBaseUrl, String frontendUrl) {
        if (TauriOAuthUtils.isTauriState(request)) {
            return resolveTauri(request, redirectBaseUrl);
        }
        Optional<String> landingBase = RedirectBaseUrl.landingBase(redirectBaseUrl, frontendUrl);
        String cookiePath = localCookiePath(request);
        // The SPA cookie path already includes the browser-side base path, so only add an origin.
        if (cookiePath != null) {
            return landingBase.flatMap(RedirectBaseUrl::origin).orElse("") + cookiePath;
        }
        return landingBase
                .map(base -> base + TauriOAuthUtils.defaultCallbackPath(""))
                .orElseGet(() -> TauriOAuthUtils.defaultCallbackPath(request.getContextPath()));
    }

    /** Only the backend serves the desktop callback page, so a separate frontend is ignored. */
    public static String resolveTauri(HttpServletRequest request, String redirectBaseUrl) {
        return RedirectBaseUrl.parse(redirectBaseUrl)
                .map(base -> base + TauriOAuthUtils.defaultTauriCallbackPath(""))
                .orElseGet(
                        () -> TauriOAuthUtils.defaultTauriCallbackPath(request.getContextPath()));
    }

    private static String localCookiePath(HttpServletRequest request) {
        String cookiePath = TauriOAuthUtils.extractRedirectPathFromCookie(request);
        return cookiePath != null && TauriOAuthUtils.isLocalRedirectPath(cookiePath)
                ? cookiePath
                : null;
    }
}
