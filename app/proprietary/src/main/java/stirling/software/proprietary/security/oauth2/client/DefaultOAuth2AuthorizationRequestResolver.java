package stirling.software.proprietary.security.oauth2.client;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.security.web.RequestMatcher;

/**
 * Spring's default resolver: matches {@code <base>/{registrationId}}, adds state, OIDC nonce and
 * PKCE for public clients, and expands {@code {baseUrl}} style redirect URI templates.
 */
public class DefaultOAuth2AuthorizationRequestResolver
        implements OAuth2AuthorizationRequestResolver {

    public static final String REGISTRATION_ID = "registration_id";
    public static final String NONCE = "nonce";
    public static final String CODE_VERIFIER = "code_verifier";

    private static final SecureRandom RANDOM = new SecureRandom();

    private final ClientRegistrationRepository repository;
    private final String baseUri;

    public DefaultOAuth2AuthorizationRequestResolver(
            ClientRegistrationRepository repository, String authorizationRequestBaseUri) {
        this.repository = repository;
        this.baseUri = authorizationRequestBaseUri;
    }

    @Override
    public OAuth2AuthorizationRequest resolve(HttpServletRequest request) {
        String registrationId = registrationId(request);
        return registrationId == null ? null : resolve(request, registrationId, action(request));
    }

    @Override
    public OAuth2AuthorizationRequest resolve(
            HttpServletRequest request, String clientRegistrationId) {
        return clientRegistrationId == null
                ? null
                : resolve(request, clientRegistrationId, action(request));
    }

    private OAuth2AuthorizationRequest resolve(
            HttpServletRequest request, String registrationId, String action) {
        ClientRegistration registration = repository.findByRegistrationId(registrationId);
        if (registration == null) {
            throw new IllegalArgumentException(
                    "Invalid Client Registration with Id: " + registrationId);
        }
        if (!AuthorizationGrantType.AUTHORIZATION_CODE.equals(
                registration.getAuthorizationGrantType())) {
            throw new IllegalArgumentException(
                    "Invalid Authorization Grant Type ("
                            + registration.getAuthorizationGrantType().getValue()
                            + ") for Client Registration with Id: "
                            + registrationId);
        }
        OAuth2AuthorizationRequest.Builder builder =
                OAuth2AuthorizationRequest.authorizationCode()
                        .attributes(a -> a.put(REGISTRATION_ID, registrationId))
                        .clientId(registration.getClientId())
                        .authorizationUri(registration.getProviderDetails().getAuthorizationUri())
                        .redirectUri(expandRedirectUri(request, registration, action))
                        .scopes(registration.getScopes())
                        .state(randomKey(32, true));
        if (registration.getScopes().contains("openid")) {
            String nonce = randomKey(96, false);
            builder.attributes(a -> a.put(NONCE, nonce));
            builder.additionalParameters(p -> p.put(NONCE, sha256(nonce)));
        }
        if (ClientAuthenticationMethod.NONE.equals(registration.getClientAuthenticationMethod())) {
            String verifier = randomKey(96, false);
            builder.attributes(a -> a.put(CODE_VERIFIER, verifier));
            builder.additionalParameters(
                    p -> {
                        p.put("code_challenge", sha256(verifier));
                        p.put("code_challenge_method", "S256");
                    });
        }
        return builder.build();
    }

    private String registrationId(HttpServletRequest request) {
        String path = RequestMatcher.pathWithinApplication(request);
        String prefix = baseUri + "/";
        if (!path.startsWith(prefix)) {
            return null;
        }
        String id = path.substring(prefix.length());
        return id.isEmpty() || id.contains("/") ? null : id;
    }

    private static String action(HttpServletRequest request) {
        String action = request.getParameter("action");
        return action == null ? "login" : action;
    }

    /** Spring's {@code {baseUrl}}, {@code {registrationId}} and {@code {action}} expansion. */
    static String expandRedirectUri(
            HttpServletRequest request, ClientRegistration registration, String action) {
        String template = registration.getRedirectUri();
        if (template.indexOf('{') < 0) {
            return template;
        }
        URI full = URI.create(fullRequestUrl(request));
        String scheme = full.getScheme() == null ? "" : full.getScheme();
        String host = full.getHost() == null ? "" : full.getHost();
        String port = full.getPort() == -1 ? "" : ":" + full.getPort();
        String path = request.getContextPath() == null ? "" : request.getContextPath();
        Map<String, String> vars = new HashMap<>();
        vars.put("registrationId", registration.getRegistrationId());
        vars.put("baseScheme", scheme);
        vars.put("baseHost", host);
        vars.put("basePort", port);
        vars.put("basePath", path);
        vars.put("baseUrl", scheme + "://" + host + port + path);
        vars.put("action", action == null ? "" : action);
        String result = template;
        for (Map.Entry<String, String> e : vars.entrySet()) {
            result = result.replace("{" + e.getKey() + "}", e.getValue());
        }
        return result;
    }

    /** Spring's {@code UrlUtils.buildFullRequestUrl}: default ports are omitted. */
    static String fullRequestUrl(HttpServletRequest request) {
        String scheme = request.getScheme();
        int port = request.getServerPort();
        StringBuilder url = new StringBuilder(scheme).append("://").append(request.getServerName());
        boolean defaultPort =
                ("http".equals(scheme) && port == 80) || ("https".equals(scheme) && port == 443);
        if (!defaultPort && port > 0) {
            url.append(':').append(port);
        }
        url.append(request.getRequestURI());
        return url.toString();
    }

    static String randomKey(int bytes, boolean padding) {
        byte[] key = new byte[bytes];
        RANDOM.nextBytes(key);
        Base64.Encoder encoder =
                padding ? Base64.getUrlEncoder() : Base64.getUrlEncoder().withoutPadding();
        return encoder.encodeToString(key);
    }

    static String sha256(String value) {
        try {
            byte[] digest =
                    MessageDigest.getInstance("SHA-256")
                            .digest(value.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
