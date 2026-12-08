package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.web.MediaType;
import stirling.software.proprietary.security.oauth2.client.AuthorizationGrantType;
import stirling.software.proprietary.security.oauth2.client.ClientRegistration;
import stirling.software.proprietary.security.oauth2.client.IdTokenClaimNames;
import stirling.software.proprietary.security.oauth2.client.OAuth2AccessToken;
import stirling.software.proprietary.security.oauth2.client.OidcIdToken;
import stirling.software.proprietary.security.oauth2.client.OidcUser;
import stirling.software.proprietary.security.oauth2.client.OidcUserRequest;
import stirling.software.proprietary.testsupport.forkb.StubHttpEndpoint;

/**
 * Drives the real OIDC user service against a loopback /userinfo stub, so these tests fail if the
 * userinfo validation changes underneath us.
 */
@ExtendWith(MockitoExtension.class)
class CustomOAuth2UserServiceUserInfoTest {

    private static final String EMAIL = "fernando@example.com";

    @Mock private UserService userService;
    @Mock private LoginAttemptService loginAttemptService;

    private CustomOAuth2UserService service;
    private StubHttpEndpoint userInfoServer;
    private String userInfoUri;

    @BeforeEach
    void setUp() throws Exception {
        ApplicationProperties.Security.OAUTH2 props = new ApplicationProperties.Security.OAUTH2();
        props.setEnabled(true);
        props.setUseAsUsername("email");
        service = new CustomOAuth2UserService(props, userService, loginAttemptService);

        userInfoServer = new StubHttpEndpoint("/adfs/userinfo");
        userInfoUri = userInfoServer.uri();
    }

    @AfterEach
    void stopUserInfo() {
        userInfoServer.close();
    }

    @Test
    void adfsStyle_emailInIdToken_sparseUserInfo_logsInWithoutCallingUserInfo() {

        OidcUser user = service.loadUser(request(idTokenClaims(EMAIL), userInfoUri));

        assertThat(user.getName()).isEqualTo(EMAIL);
        assertThat(userInfoServer.hits()).isZero();
    }

    @Test
    void emailOnlyFromUserInfo_stillCallsUserInfoAndLogsIn() {
        userInfoServer.respondWith(
                "{\"sub\":\"abc-123\",\"email\":\"" + EMAIL + "\"}",
                MediaType.APPLICATION_JSON_VALUE);

        OidcUser user = service.loadUser(request(idTokenClaims(null), userInfoUri));

        assertThat(user.getName()).isEqualTo(EMAIL);
        assertThat(userInfoServer.hits()).isEqualTo(1);
    }

    @Test
    void emailMissingFromIdTokenAndUserInfo_rejectsLogin() {
        userInfoServer.respondWith("{\"sub\":\"abc-123\"}", MediaType.APPLICATION_JSON_VALUE);

        OidcUserRequest request = request(idTokenClaims(null), userInfoUri);

        assertThrows(OAuth2AuthenticationException.class, () -> service.loadUser(request));
        assertThat(userInfoServer.hits()).isEqualTo(1);
    }

    @Test
    void registrationClaimInIdToken_applicationClaimOnlyInUserInfo_stillCallsUserInfo() {
        userInfoServer.respondWith(
                "{\"sub\":\"abc-123\",\"preferred_username\":\"fernando\",\"email\":\""
                        + EMAIL
                        + "\"}",
                MediaType.APPLICATION_JSON_VALUE);
        Map<String, Object> claims = idTokenClaims(null);
        claims.put("preferred_username", "fernando");

        OidcUser user = service.loadUser(request(claims, userInfoUri, "preferred_username"));

        assertThat(user.getName()).isEqualTo(EMAIL);
        assertThat(userInfoServer.hits()).isEqualTo(1);
    }

    @Test
    void registrationAndApplicationClaimsBothInIdToken_skipsUserInfo() {
        Map<String, Object> claims = idTokenClaims(EMAIL);
        claims.put("preferred_username", "fernando");

        OidcUser user = service.loadUser(request(claims, userInfoUri, "preferred_username"));

        assertThat(user.getName()).isEqualTo(EMAIL);
        assertThat(userInfoServer.hits()).isZero();
    }

    @Test
    void noUserInfoEndpoint_neverCallsUserInfo() {
        assertThat(service.shouldRetrieveUserInfo(request(idTokenClaims(null), null))).isFalse();
    }

    private static Map<String, Object> idTokenClaims(String email) {
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put(IdTokenClaimNames.SUB, "abc-123");
        claims.put(IdTokenClaimNames.ISS, "https://sts.example.com/adfs");
        claims.put(IdTokenClaimNames.AUD, List.of("client-id"));
        claims.put(IdTokenClaimNames.IAT, Instant.now());
        claims.put(IdTokenClaimNames.EXP, Instant.now().plusSeconds(3600));
        if (email != null) {
            claims.put("email", email);
        }
        return claims;
    }

    private static OidcUserRequest request(Map<String, Object> claims, String userInfoUri) {
        return request(claims, userInfoUri, "email");
    }

    private static OidcUserRequest request(
            Map<String, Object> claims, String userInfoUri, String registrationUsernameClaim) {
        ClientRegistration registration =
                ClientRegistration.withRegistrationId("adfs")
                        .clientId("client-id")
                        .clientSecret("client-secret")
                        .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                        .redirectUri("https://app.example.com/login/oauth2/code/adfs")
                        .authorizationUri("https://sts.example.com/adfs/oauth2/authorize")
                        .tokenUri("https://sts.example.com/adfs/oauth2/token")
                        .jwkSetUri("https://sts.example.com/adfs/discovery/keys")
                        .userInfoUri(userInfoUri)
                        .userNameAttributeName(registrationUsernameClaim)
                        .scope("openid", "profile", "email")
                        .build();
        OAuth2AccessToken accessToken =
                new OAuth2AccessToken(
                        OAuth2AccessToken.TokenType.BEARER,
                        "access-token",
                        Instant.now(),
                        Instant.now().plusSeconds(3600),
                        Set.of("openid", "profile", "email"));
        OidcIdToken idToken =
                new OidcIdToken("id-token", Instant.now(), Instant.now().plusSeconds(3600), claims);
        return new OidcUserRequest(registration, accessToken, idToken);
    }
}
