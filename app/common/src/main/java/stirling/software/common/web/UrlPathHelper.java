package stirling.software.common.web;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

import jakarta.servlet.http.HttpServletRequest;

/** Spring's UrlPathHelper defaults: decoded, semicolon content removed, context path stripped. */
public class UrlPathHelper {

    public String getPathWithinApplication(HttpServletRequest request) {
        String uri = decode(removeSemicolonContent(request.getRequestURI()));
        String context = decode(removeSemicolonContent(request.getContextPath()));
        if (!context.isEmpty() && uri.startsWith(context)) {
            String rest = uri.substring(context.length());
            return rest.isEmpty() ? "/" : rest;
        }
        return uri;
    }

    static String removeSemicolonContent(String path) {
        if (path == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(path.length());
        int i = 0;
        while (i < path.length()) {
            int semi = path.indexOf(';', i);
            if (semi < 0) {
                out.append(path, i, path.length());
                break;
            }
            out.append(path, i, semi);
            int slash = path.indexOf('/', semi);
            if (slash < 0) {
                break;
            }
            i = slash;
        }
        return out.toString();
    }

    private static String decode(String s) {
        try {
            return URLDecoder.decode(s.replace("+", "%2B"), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return s;
        }
    }
}
