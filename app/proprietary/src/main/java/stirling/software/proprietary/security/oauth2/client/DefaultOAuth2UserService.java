package stirling.software.proprietary.security.oauth2.client;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;
import stirling.software.common.security.OAuth2User;
import stirling.software.common.security.SimpleGrantedAuthority;

import tools.jackson.databind.json.JsonMapper;

/** Spring's default user service: GET the UserInfo endpoint with the bearer access token. */
public class DefaultOAuth2UserService implements OAuth2UserService<OAuth2UserRequest, OAuth2User> {

    static final HttpClient CLIENT =
            HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(30))
                    .followRedirects(HttpClient.Redirect.NORMAL)
                    .build();
    static final JsonMapper JSON = JsonMapper.builder().build();

    private static final String INVALID_USER_INFO_RESPONSE = "invalid_user_info_response";

    @Override
    public OAuth2User loadUser(OAuth2UserRequest userRequest) {
        ClientRegistration registration = userRequest.getClientRegistration();
        String userNameAttributeName =
                registration.getProviderDetails().getUserInfoEndpoint().getUserNameAttributeName();
        Map<String, Object> attributes = fetchAttributes(userRequest);
        Set<GrantedAuthority> authorities = new LinkedHashSet<>();
        authorities.add(new OAuth2UserAuthority(attributes, userNameAttributeName));
        for (String scope : userRequest.getAccessToken().getScopes()) {
            authorities.add(new SimpleGrantedAuthority("SCOPE_" + scope));
        }
        return new DefaultOAuth2User(authorities, attributes, userNameAttributeName);
    }

    /** The UserInfo response as a map; also used by the OIDC user service. */
    static Map<String, Object> fetchAttributes(OAuth2UserRequest userRequest) {
        ClientRegistration registration = userRequest.getClientRegistration();
        String uri = registration.getProviderDetails().getUserInfoEndpoint().getUri();
        if (uri == null || uri.isEmpty()) {
            throw new OAuth2AuthenticationException(
                    new OAuth2Error(
                            "missing_user_info_uri",
                            "Missing required UserInfo Uri in UserInfoEndpoint for Client"
                                    + " Registration: "
                                    + registration.getRegistrationId(),
                            null));
        }
        String userNameAttributeName =
                registration.getProviderDetails().getUserInfoEndpoint().getUserNameAttributeName();
        if (userNameAttributeName == null || userNameAttributeName.isEmpty()) {
            throw new OAuth2AuthenticationException(
                    new OAuth2Error(
                            "missing_user_name_attribute",
                            "Missing required \"user name\" attribute name in UserInfoEndpoint for"
                                    + " Client Registration: "
                                    + registration.getRegistrationId(),
                            null));
        }
        try {
            HttpResponse<String> response =
                    CLIENT.send(
                            HttpRequest.newBuilder(URI.create(uri))
                                    .timeout(Duration.ofSeconds(30))
                                    .header("Accept", "application/json")
                                    .header(
                                            "Authorization",
                                            "Bearer "
                                                    + userRequest.getAccessToken().getTokenValue())
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() / 100 != 2) {
                throw failure(uri, errorDetails(response));
            }
            @SuppressWarnings("unchecked")
            Map<String, Object> attributes = JSON.readValue(response.body(), Map.class);
            return attributes;
        } catch (OAuth2AuthenticationException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw failure(uri, e.getMessage());
        } catch (IOException | RuntimeException e) {
            throw failure(uri, e.getMessage());
        }
    }

    // Spring reads the error from the WWW-Authenticate bearer challenge or the JSON body.
    private static String errorDetails(HttpResponse<String> response) {
        String challenge = response.headers().firstValue("WWW-Authenticate").orElse(null);
        if (challenge != null && !challenge.isBlank()) {
            return "Error details: [" + challenge + "]";
        }
        return "Error details: [HTTP " + response.statusCode() + "]";
    }

    private static OAuth2AuthenticationException failure(String uri, String detail) {
        OAuth2Error error =
                new OAuth2Error(
                        INVALID_USER_INFO_RESPONSE,
                        "An error occurred while attempting to retrieve the UserInfo Resource: "
                                + "[UserInfo Uri: "
                                + uri
                                + "] "
                                + detail,
                        null);
        return new OAuth2AuthenticationException(error, error.toString());
    }
}
