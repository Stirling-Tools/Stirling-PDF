package stirling.software.common.security.web;

import jakarta.servlet.http.HttpServletRequest;

/** Spring's {@code CorsConfigurationSource}: the CORS rules for a request, or null for none. */
@FunctionalInterface
public interface CorsConfigurationSource {

    CorsConfiguration getCorsConfiguration(HttpServletRequest request);
}
