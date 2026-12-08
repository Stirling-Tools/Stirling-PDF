package stirling.software.common.security;

import jakarta.servlet.http.HttpServletRequest;

public class WebAuthenticationDetailsSource {

    public WebAuthenticationDetails buildDetails(HttpServletRequest request) {
        return new WebAuthenticationDetails(request);
    }
}
