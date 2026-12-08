package stirling.software.common.security.web;

import java.io.IOException;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Prefixes context-relative URLs with the context path, then sends a 302. */
public class DefaultRedirectStrategy implements RedirectStrategy {

    @Override
    public void sendRedirect(HttpServletRequest request, HttpServletResponse response, String url)
            throws IOException {
        response.sendRedirect(response.encodeRedirectURL(calculateRedirectUrl(request, url)));
    }

    static String calculateRedirectUrl(HttpServletRequest request, String url) {
        if (isAbsoluteUrl(url)) {
            return url;
        }
        return request.getContextPath() + url;
    }

    static boolean isAbsoluteUrl(String url) {
        if (url == null) {
            return false;
        }
        int colon = url.indexOf(':');
        if (colon <= 0) {
            return false;
        }
        for (int i = 0; i < colon; i++) {
            char c = url.charAt(i);
            if (!(Character.isLetterOrDigit(c) || c == '+' || c == '-' || c == '.')) {
                return false;
            }
        }
        return Character.isLetter(url.charAt(0));
    }
}
