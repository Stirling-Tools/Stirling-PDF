package stirling.software.common.security.web;

import java.util.Arrays;
import java.util.List;

import jakarta.servlet.http.HttpServletRequest;

/** Request predicate; path patterns are Spring path patterns matched within the context path. */
@FunctionalInterface
public interface RequestMatcher {

    boolean matches(HttpServletRequest request);

    static RequestMatcher any() {
        return request -> true;
    }

    /** Any of {@code patterns} ({@code /a}, {@code /a/*}, {@code /a/**}), any method. */
    static RequestMatcher paths(String... patterns) {
        return method(null, patterns);
    }

    /** {@code patterns} for HTTP {@code method} only, or any method when null. */
    static RequestMatcher method(String method, String... patterns) {
        List<String> list = Arrays.asList(patterns);
        return request -> {
            if (method != null && !method.equalsIgnoreCase(request.getMethod())) {
                return false;
            }
            String path = pathWithinApplication(request);
            for (String p : list) {
                if (pathMatches(p, path)) {
                    return true;
                }
            }
            return false;
        };
    }

    default RequestMatcher and(RequestMatcher other) {
        return request -> matches(request) && other.matches(request);
    }

    default RequestMatcher or(RequestMatcher other) {
        return request -> matches(request) || other.matches(request);
    }

    default RequestMatcher negate() {
        return request -> !matches(request);
    }

    static String pathWithinApplication(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String ctx = request.getContextPath();
        if (ctx != null && !ctx.isEmpty() && uri.startsWith(ctx)) {
            uri = uri.substring(ctx.length());
        }
        int semi = uri.indexOf(';');
        if (semi >= 0) {
            uri = uri.substring(0, semi);
        }
        return uri.isEmpty() ? "/" : uri;
    }

    /**
     * Spring PathPattern subset: literal segments, {@code *}, {@code {var}}, trailing {@code /**}.
     */
    static boolean pathMatches(String pattern, String path) {
        if (pattern.equals("/**") || pattern.equals("**")) {
            return true;
        }
        if (pattern.endsWith("/**")) {
            String base = pattern.substring(0, pattern.length() - 3);
            return path.equals(base)
                    || (path.startsWith(base + "/") && segmentsMatch(base, path, true));
        }
        return segmentsMatch(pattern, path, false);
    }

    private static boolean segmentsMatch(String pattern, String path, boolean prefixOnly) {
        String[] p = pattern.split("/", -1);
        String[] s = path.split("/", -1);
        if (prefixOnly ? s.length < p.length : s.length != p.length) {
            return false;
        }
        for (int i = 0; i < p.length; i++) {
            if (!segmentMatches(p[i], s[i])) {
                return false;
            }
        }
        return true;
    }

    private static boolean segmentMatches(String pattern, String segment) {
        if (pattern.equals("*") || (pattern.startsWith("{") && pattern.endsWith("}"))) {
            return !segment.isEmpty();
        }
        if (pattern.indexOf('*') < 0) {
            return pattern.equals(segment);
        }
        StringBuilder regex = new StringBuilder();
        for (String part : pattern.split("\\*", -1)) {
            if (!regex.isEmpty()) {
                regex.append(".*");
            }
            regex.append(java.util.regex.Pattern.quote(part));
        }
        return segment.matches(regex.toString());
    }
}
