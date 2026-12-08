package stirling.software.common.security.web;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

/** Spring's path-pattern CORS source: the first registered pattern that matches wins. */
public class UrlBasedCorsConfigurationSource implements CorsConfigurationSource {

    private final Map<String, CorsConfiguration> configurations = new LinkedHashMap<>();

    public void registerCorsConfiguration(String pattern, CorsConfiguration config) {
        configurations.put(pattern, config);
    }

    public Map<String, CorsConfiguration> getCorsConfigurations() {
        return Collections.unmodifiableMap(configurations);
    }

    @Override
    public CorsConfiguration getCorsConfiguration(HttpServletRequest request) {
        String path = RequestMatcher.pathWithinApplication(request);
        for (Map.Entry<String, CorsConfiguration> e : configurations.entrySet()) {
            if (RequestMatcher.pathMatches(e.getKey(), path)) {
                return e.getValue();
            }
        }
        return null;
    }
}
