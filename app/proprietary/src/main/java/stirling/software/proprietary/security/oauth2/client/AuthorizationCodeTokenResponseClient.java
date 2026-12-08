package stirling.software.proprietary.security.oauth2.client;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;

/** Spring's authorization code token client: form POST to the token endpoint, JSON back. */
public class AuthorizationCodeTokenResponseClient {

    /** The parsed token response; extra parameters include {@code id_token}. */
    public record TokenResponse(
            OAuth2AccessToken accessToken, Map<String, Object> additionalParameters) {}

    private static final String INVALID_TOKEN_RESPONSE = "invalid_token_response";

    public TokenResponse getTokenResponse(
            ClientRegistration registration,
            OAuth2AuthorizationRequest authorizationRequest,
            String code) {
        Map<String, String> form = new LinkedHashMap<>();
        form.put("grant_type", "authorization_code");
        form.put("code", code);
        if (authorizationRequest.getRedirectUri() != null) {
            form.put("redirect_uri", authorizationRequest.getRedirectUri());
        }
        String verifier =
                authorizationRequest.getAttribute(
                        DefaultOAuth2AuthorizationRequestResolver.CODE_VERIFIER);
        if (verifier != null) {
            form.put("code_verifier", verifier);
        }
        ClientAuthenticationMethod method = registration.getClientAuthenticationMethod();
        HttpRequest.Builder request =
                HttpRequest.newBuilder(URI.create(registration.getProviderDetails().getTokenUri()))
                        .timeout(Duration.ofSeconds(30))
                        .header("Accept", "application/json;charset=UTF-8")
                        .header("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
        if (ClientAuthenticationMethod.CLIENT_SECRET_BASIC.equals(method)) {
            String credentials =
                    encode(registration.getClientId())
                            + ":"
                            + encode(registration.getClientSecret());
            request.header(
                    "Authorization",
                    "Basic "
                            + Base64.getEncoder()
                                    .encodeToString(credentials.getBytes(StandardCharsets.UTF_8)));
        } else if (ClientAuthenticationMethod.CLIENT_SECRET_POST.equals(method)) {
            form.put("client_id", registration.getClientId());
            form.put("client_secret", registration.getClientSecret());
        } else {
            form.put("client_id", registration.getClientId());
        }
        String body =
                form.entrySet().stream()
                        .map(e -> encode(e.getKey()) + "=" + encode(e.getValue()))
                        .collect(Collectors.joining("&"));
        HttpResponse<String> response;
        try {
            response =
                    DefaultOAuth2UserService.CLIENT.send(
                            request.POST(HttpRequest.BodyPublishers.ofString(body)).build(),
                            HttpResponse.BodyHandlers.ofString());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw invalidResponse(e.getMessage(), e);
        } catch (IOException e) {
            throw invalidResponse(e.getMessage(), e);
        }
        Map<String, Object> json = parse(response.body());
        if (json != null && json.get("error") != null) {
            OAuth2Error error =
                    new OAuth2Error(
                            json.get("error").toString(),
                            json.get("error_description") == null
                                    ? null
                                    : json.get("error_description").toString(),
                            json.get("error_uri") == null
                                    ? null
                                    : json.get("error_uri").toString());
            throw new OAuth2AuthenticationException(error, error.toString());
        }
        if (response.statusCode() / 100 != 2 || json == null) {
            throw invalidResponse("HTTP " + response.statusCode(), null);
        }
        return toTokenResponse(json, registration);
    }

    private static TokenResponse toTokenResponse(
            Map<String, Object> json, ClientRegistration registration) {
        Object accessToken = json.get("access_token");
        Object tokenType = json.get("token_type");
        if (accessToken == null
                || tokenType == null
                || !"bearer".equalsIgnoreCase(tokenType.toString())) {
            throw invalidResponse("tokenType cannot be null", null);
        }
        Instant issuedAt = Instant.now();
        long expiresIn = 0;
        if (json.get("expires_in") != null) {
            try {
                expiresIn = Long.parseLong(json.get("expires_in").toString());
            } catch (NumberFormatException ignored) {
                // Spring treats an unparsable expires_in as absent
            }
        }
        Instant expiresAt =
                expiresIn > 0 ? issuedAt.plusSeconds(expiresIn) : issuedAt.plusSeconds(1);
        Set<String> scopes =
                json.get("scope") == null
                        ? new LinkedHashSet<>(registration.getScopes())
                        : new LinkedHashSet<>(
                                Arrays.asList(json.get("scope").toString().split(" ")));
        Map<String, Object> additional = new LinkedHashMap<>(json);
        for (String key :
                new String[] {
                    "access_token", "token_type", "expires_in", "refresh_token", "scope"
                }) {
            additional.remove(key);
        }
        return new TokenResponse(
                new OAuth2AccessToken(
                        OAuth2AccessToken.TokenType.BEARER,
                        accessToken.toString(),
                        issuedAt,
                        expiresAt,
                        scopes),
                additional);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> parse(String body) {
        if (body == null || body.isBlank()) {
            return null;
        }
        try {
            return DefaultOAuth2UserService.JSON.readValue(body, Map.class);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static OAuth2AuthenticationException invalidResponse(String detail, Throwable cause) {
        OAuth2Error error =
                new OAuth2Error(
                        INVALID_TOKEN_RESPONSE,
                        "An error occurred while attempting to retrieve the OAuth 2.0 Access Token Response: "
                                + detail,
                        null);
        return cause == null
                ? new OAuth2AuthenticationException(error, error.toString())
                : new OAuth2AuthenticationException(error, error.toString(), cause);
    }

    private static String encode(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }
}
