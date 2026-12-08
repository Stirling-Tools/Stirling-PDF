package stirling.software.common.security.oauth2;

import java.io.IOException;
import java.util.function.Consumer;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.web.RequestMatcher;
import stirling.software.common.web.OncePerRequestFilter;

import tools.jackson.databind.json.JsonMapper;

/** Spring's metadata filter: GET {@value #DEFAULT_PATH}/** answers the RFC 9728 document. */
public class OAuth2ProtectedResourceMetadataFilter extends OncePerRequestFilter {

    public static final String DEFAULT_PATH = "/.well-known/oauth-protected-resource";

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final RequestMatcher MATCHER =
            RequestMatcher.method("GET", DEFAULT_PATH + "/**");

    private final Consumer<OAuth2ProtectedResourceMetadata.Builder> customizer;

    public OAuth2ProtectedResourceMetadataFilter(
            Consumer<OAuth2ProtectedResourceMetadata.Builder> customizer) {
        this.customizer = customizer;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (!MATCHER.matches(request)) {
            chain.doFilter(request, response);
            return;
        }
        OAuth2ProtectedResourceMetadata.Builder builder =
                OAuth2ProtectedResourceMetadata.builder()
                        .resource(resolveResourceIdentifier(request))
                        .bearerMethod("header")
                        .tlsClientCertificateBoundAccessTokens(true);
        customizer.accept(builder);
        response.setContentType("application/json");
        JSON.writeValue(response.getOutputStream(), builder.build().getClaims());
    }

    private static String resolveResourceIdentifier(HttpServletRequest request) {
        String path = request.getRequestURI().replace(DEFAULT_PATH, "");
        StringBuilder url =
                new StringBuilder(request.getScheme())
                        .append("://")
                        .append(request.getServerName());
        int port = request.getServerPort();
        boolean defaultPort =
                ("http".equals(request.getScheme()) && port == 80)
                        || ("https".equals(request.getScheme()) && port == 443);
        if (!defaultPort) {
            url.append(':').append(port);
        }
        return url.append(path).toString();
    }
}
