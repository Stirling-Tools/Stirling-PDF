package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;

/** Redirects to the login page. */
public class LoginUrlAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private final String loginFormUrl;
    private final RedirectStrategy redirectStrategy = new DefaultRedirectStrategy();

    public LoginUrlAuthenticationEntryPoint(String loginFormUrl) {
        this.loginFormUrl = loginFormUrl;
    }

    public String getLoginFormUrl() {
        return loginFormUrl;
    }

    @Override
    public void commence(
            HttpServletRequest request,
            HttpServletResponse response,
            AuthenticationException authException)
            throws IOException {
        if (DefaultRedirectStrategy.isAbsoluteUrl(loginFormUrl)) {
            redirectStrategy.sendRedirect(request, response, loginFormUrl);
            return;
        }
        StringBuilder url = new StringBuilder();
        url.append(request.getScheme()).append("://").append(request.getServerName());
        int port = request.getServerPort();
        boolean defaultPort =
                ("http".equals(request.getScheme()) && port == 80)
                        || ("https".equals(request.getScheme()) && port == 443);
        if (!defaultPort) {
            url.append(':').append(port);
        }
        url.append(request.getContextPath()).append(loginFormUrl);
        redirectStrategy.sendRedirect(request, response, url.toString());
    }
}
