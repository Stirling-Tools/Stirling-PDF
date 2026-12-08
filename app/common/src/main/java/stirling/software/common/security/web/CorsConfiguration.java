package stirling.software.common.security.web;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Subset of Spring's {@code CorsConfiguration} used here, with origin-pattern matching. */
public class CorsConfiguration {

    private List<String> allowedOriginPatterns = List.of();
    private List<Pattern> compiledOrigins = List.of();
    private boolean anyOrigin;
    private List<String> allowedMethods = List.of("GET", "HEAD", "POST");
    private List<String> allowedHeaders = List.of();
    private List<String> exposedHeaders = List.of();
    private Boolean allowCredentials;
    private Long maxAge;

    public void setAllowedOriginPatterns(List<String> patterns) {
        this.allowedOriginPatterns = List.copyOf(patterns);
        List<Pattern> compiled = new ArrayList<>();
        boolean any = false;
        for (String p : patterns) {
            String trimmed = p.trim();
            if (trimmed.equals("*")) {
                any = true;
            } else {
                compiled.add(toRegex(trimmed));
            }
        }
        this.compiledOrigins = compiled;
        this.anyOrigin = any;
    }

    // Spring OriginPattern: '*' wildcards and an optional ':[*]' or ':[80,443]' port list.
    private static Pattern toRegex(String pattern) {
        String ports = null;
        String base = pattern;
        if (base.endsWith("]")) {
            int idx = base.lastIndexOf(":[");
            if (idx > 0) {
                ports = base.substring(idx + 2, base.length() - 1);
                base = base.substring(0, idx);
            }
        }
        StringBuilder regex = new StringBuilder();
        String[] parts = base.split("\\*", -1);
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) {
                regex.append(".*");
            }
            regex.append(Pattern.quote(parts[i]));
        }
        if (ports != null) {
            if (ports.equals("*")) {
                regex.append("(:\\d+)?");
            } else {
                regex.append("(:(")
                        .append(String.join("|", ports.split("\\s*,\\s*")))
                        .append("))?");
            }
        }
        return Pattern.compile(regex.toString(), Pattern.CASE_INSENSITIVE);
    }

    public List<String> getAllowedOriginPatterns() {
        return allowedOriginPatterns;
    }

    public void setAllowedMethods(List<String> methods) {
        this.allowedMethods = methods.stream().map(m -> m.toUpperCase(Locale.ROOT)).toList();
    }

    public void setAllowedHeaders(List<String> headers) {
        this.allowedHeaders = List.copyOf(headers);
    }

    public void setExposedHeaders(List<String> headers) {
        this.exposedHeaders = List.copyOf(headers);
    }

    public void setAllowCredentials(Boolean allowCredentials) {
        this.allowCredentials = allowCredentials;
    }

    public void setMaxAge(Long maxAge) {
        this.maxAge = maxAge;
    }

    public List<String> getExposedHeaders() {
        return exposedHeaders;
    }

    public Boolean getAllowCredentials() {
        return allowCredentials;
    }

    public Long getMaxAge() {
        return maxAge;
    }

    /** The value for Access-Control-Allow-Origin, or null when the origin is not allowed. */
    public String checkOrigin(String origin) {
        if (origin == null || origin.isBlank()) {
            return null;
        }
        String normalized =
                origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin;
        if (anyOrigin) {
            return normalized;
        }
        for (Pattern p : compiledOrigins) {
            if (p.matcher(normalized).matches()) {
                return normalized;
            }
        }
        return null;
    }

    public List<String> checkHttpMethod(String method) {
        if (method == null) {
            return null;
        }
        if (allowedMethods.contains("*")) {
            return List.of(method.toUpperCase(Locale.ROOT));
        }
        return allowedMethods.contains(method.toUpperCase(Locale.ROOT)) ? allowedMethods : null;
    }

    public List<String> checkHeaders(List<String> requested) {
        if (requested.isEmpty()) {
            return List.of();
        }
        if (allowedHeaders.isEmpty()) {
            return null;
        }
        boolean any = allowedHeaders.contains("*");
        List<String> result = new ArrayList<>();
        for (String h : requested) {
            String name = h.trim();
            if (name.isEmpty()) {
                continue;
            }
            if (any) {
                result.add(name);
                continue;
            }
            for (String allowed : allowedHeaders) {
                if (allowed.equalsIgnoreCase(name)) {
                    result.add(name);
                    break;
                }
            }
        }
        return result.isEmpty() ? null : result;
    }
}
