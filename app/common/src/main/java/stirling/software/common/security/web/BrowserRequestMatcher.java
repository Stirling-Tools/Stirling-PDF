package stirling.software.common.security.web;

import java.util.List;
import java.util.Locale;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Spring's login-page entry point matcher: not an XHR and an Accept header compatible with HTML,
 * XHTML, images or plain text. A bare or missing {@code *}/{@code *} Accept does not match.
 */
public final class BrowserRequestMatcher implements RequestMatcher {

    private static final List<String[]> BROWSER_TYPES =
            List.of(
                    new String[] {"application", "xhtml+xml"},
                    new String[] {"image", "*"},
                    new String[] {"text", "html"},
                    new String[] {"text", "plain"});

    @Override
    public boolean matches(HttpServletRequest request) {
        if ("XMLHttpRequest".equals(request.getHeader("X-Requested-With"))) {
            return false;
        }
        String accept = request.getHeader("Accept");
        if (accept == null || accept.isBlank()) {
            return false;
        }
        for (String part : accept.split(",")) {
            String type = part.split(";")[0].trim().toLowerCase(Locale.ROOT);
            int slash = type.indexOf('/');
            if (slash < 0 || type.equals("*/*")) {
                continue;
            }
            String main = type.substring(0, slash);
            String sub = type.substring(slash + 1);
            for (String[] b : BROWSER_TYPES) {
                if (compatible(main, b[0]) && compatible(sub, b[1])) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean compatible(String a, String b) {
        return a.equals("*") || b.equals("*") || a.equals(b);
    }
}
