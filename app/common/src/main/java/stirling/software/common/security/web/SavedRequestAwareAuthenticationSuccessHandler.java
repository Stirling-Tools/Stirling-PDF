package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.NullRequestCache;
import stirling.software.common.security.RequestCache;
import stirling.software.common.security.SavedRequest;

/** Redirects to the request saved before login, else behaves as the simple handler. */
public class SavedRequestAwareAuthenticationSuccessHandler
        extends SimpleUrlAuthenticationSuccessHandler {

    // The chains here run with a null request cache, so nothing is ever saved.
    private RequestCache requestCache = new NullRequestCache();

    @Override
    public void onAuthenticationSuccess(
            HttpServletRequest request, HttpServletResponse response, Authentication authentication)
            throws IOException, ServletException {
        SavedRequest savedRequest = requestCache.getRequest(request, response);
        if (savedRequest == null || isAlwaysUseDefaultTargetUrl()) {
            super.onAuthenticationSuccess(request, response, authentication);
            return;
        }
        requestCache.removeRequest(request, response);
        clearAuthenticationAttributes(request);
        getRedirectStrategy().sendRedirect(request, response, savedRequest.getRedirectUrl());
    }

    public void setRequestCache(RequestCache requestCache) {
        this.requestCache = requestCache;
    }

    protected RequestCache getRequestCache() {
        return requestCache;
    }
}
