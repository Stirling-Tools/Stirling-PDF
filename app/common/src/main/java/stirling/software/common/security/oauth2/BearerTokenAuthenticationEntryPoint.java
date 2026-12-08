package stirling.software.common.security.oauth2;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Function;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.AuthenticationEntryPoint;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;

/** Spring's RFC 6750 entry point: 401 plus a {@code WWW-Authenticate: Bearer} challenge. */
public final class BearerTokenAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private String realmName;
    private Function<HttpServletRequest, String> resourceMetadataParameterResolver = r -> null;

    public void setRealmName(String realmName) {
        this.realmName = realmName;
    }

    public void setResourceMetadataParameterResolver(
            Function<HttpServletRequest, String> resolver) {
        this.resourceMetadataParameterResolver = resolver;
    }

    @Override
    public void commence(
            HttpServletRequest request, HttpServletResponse response, AuthenticationException ex) {
        Map<String, String> parameters = new LinkedHashMap<>();
        if (realmName != null) {
            parameters.put("realm", realmName);
        }
        if (ex instanceof OAuth2AuthenticationException oauth) {
            OAuth2Error error = oauth.getError();
            parameters.put("error", error.getErrorCode());
            if (error.getDescription() != null && !error.getDescription().isEmpty()) {
                parameters.put("error_description", error.getDescription());
            }
            if (error.getUri() != null && !error.getUri().isEmpty()) {
                parameters.put("error_uri", error.getUri());
            }
        }
        String resourceMetadata = resourceMetadataParameterResolver.apply(request);
        if (resourceMetadata != null) {
            parameters.put("resource_metadata", resourceMetadata);
        }
        response.addHeader("WWW-Authenticate", challenge(parameters));
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
    }

    public static String challenge(Map<String, String> parameters) {
        StringBuilder value = new StringBuilder("Bearer");
        if (!parameters.isEmpty()) {
            value.append(" ");
            int i = 0;
            for (Map.Entry<String, String> e : parameters.entrySet()) {
                value.append(e.getKey()).append("=\"").append(e.getValue()).append("\"");
                if (++i != parameters.size()) {
                    value.append(", ");
                }
            }
        }
        return value.toString();
    }
}
