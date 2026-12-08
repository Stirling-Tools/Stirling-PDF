package stirling.software.common.security.web;

import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Spring's {@code CorsFilter} with {@code DefaultCorsProcessor} semantics. */
public class CorsFilter implements Filter {

    private final CorsConfigurationSource source;

    public CorsFilter(CorsConfigurationSource source) {
        this.source = source;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;
        CorsConfiguration config = source.getCorsConfiguration(request);
        boolean valid = process(config, request, response);
        if (!valid || isPreFlight(request)) {
            return;
        }
        chain.doFilter(request, response);
    }

    static boolean isPreFlight(HttpServletRequest request) {
        return "OPTIONS".equals(request.getMethod())
                && request.getHeader("Origin") != null
                && request.getHeader("Access-Control-Request-Method") != null;
    }

    private static boolean process(
            CorsConfiguration config, HttpServletRequest request, HttpServletResponse response)
            throws IOException {
        addVary(
                response,
                "Origin",
                "Access-Control-Request-Method",
                "Access-Control-Request-Headers");
        String origin = request.getHeader("Origin");
        if (origin == null || isSameOrigin(request, origin)) {
            return true;
        }
        if (response.getHeader("Access-Control-Allow-Origin") != null) {
            return true;
        }
        boolean preFlight = isPreFlight(request);
        if (config == null) {
            if (preFlight) {
                reject(response);
                return false;
            }
            return true;
        }
        String allowOrigin = config.checkOrigin(origin);
        if (allowOrigin == null) {
            reject(response);
            return false;
        }
        String method =
                preFlight
                        ? request.getHeader("Access-Control-Request-Method")
                        : request.getMethod();
        List<String> allowMethods = config.checkHttpMethod(method);
        if (allowMethods == null) {
            reject(response);
            return false;
        }
        List<String> requestHeaders = new ArrayList<>();
        if (preFlight) {
            var values = request.getHeaders("Access-Control-Request-Headers");
            while (values != null && values.hasMoreElements()) {
                requestHeaders.addAll(Arrays.asList(values.nextElement().split(",")));
            }
            requestHeaders.removeIf(h -> h.trim().isEmpty());
        }
        List<String> allowHeaders = config.checkHeaders(requestHeaders);
        if (preFlight && allowHeaders == null) {
            reject(response);
            return false;
        }
        response.setHeader("Access-Control-Allow-Origin", allowOrigin);
        if (preFlight) {
            response.setHeader("Access-Control-Allow-Methods", String.join(",", allowMethods));
            if (!allowHeaders.isEmpty()) {
                response.setHeader("Access-Control-Allow-Headers", String.join(", ", allowHeaders));
            }
        }
        if (!config.getExposedHeaders().isEmpty()) {
            response.setHeader(
                    "Access-Control-Expose-Headers", String.join(", ", config.getExposedHeaders()));
        }
        if (Boolean.TRUE.equals(config.getAllowCredentials())) {
            response.setHeader("Access-Control-Allow-Credentials", "true");
        }
        if (preFlight && config.getMaxAge() != null) {
            response.setHeader("Access-Control-Max-Age", config.getMaxAge().toString());
        }
        return true;
    }

    private static void addVary(HttpServletResponse response, String... names) {
        Collection<String> existing = response.getHeaders("Vary");
        List<String> present = new ArrayList<>();
        for (String v : existing) {
            for (String part : v.split(",")) {
                present.add(part.trim().toLowerCase(java.util.Locale.ROOT));
            }
        }
        for (String n : names) {
            if (!present.contains(n.toLowerCase(java.util.Locale.ROOT))) {
                response.addHeader("Vary", n);
            }
        }
    }

    private static boolean isSameOrigin(HttpServletRequest request, String origin) {
        try {
            URI uri = URI.create(origin);
            String scheme = request.getScheme();
            int port = request.getServerPort();
            int originPort = uri.getPort() != -1 ? uri.getPort() : defaultPort(uri.getScheme());
            return scheme.equalsIgnoreCase(uri.getScheme())
                    && request.getServerName().equalsIgnoreCase(uri.getHost())
                    && port == originPort;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static int defaultPort(String scheme) {
        return "https".equalsIgnoreCase(scheme) ? 443 : 80;
    }

    private static void reject(HttpServletResponse response) throws IOException {
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.getOutputStream()
                .write("Invalid CORS request".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        response.flushBuffer();
    }
}
