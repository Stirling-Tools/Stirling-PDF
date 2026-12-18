package stirling.software.proprietary.security.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.client.ExpectedCount.never;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.lang.reflect.Field;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.userinfo.DefaultOAuth2UserService;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AccessToken;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.oidc.IdTokenClaimNames;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import stirling.software.common.model.ApplicationProperties;

/**
 * Drives the real Spring {@link OidcUserService} against a mocked /userinfo endpoint, so these
 * tests fail if Spring's userinfo validation changes underneath us.
 */
@ExtendWith(MockitoExtension.class)
class CustomOAuth2UserServiceUserInfoTest {

    private static final String USERINFO_URI = "https://sts.example.com/adfs/userinfo";
    private static final String EMAIL = "fernando@example.com";

    @Mock private UserService userService;
    @Mock private LoginAttemptService loginAttemptService;

    private CustomOAuth2UserService service;
    private MockRestServiceServer userInfoServer;

    @BeforeEach
    void setUp() throws Exception {
        ApplicationProperties.Security.OAUTH2 props = new ApplicationProperties.Security.OAUTH2();
        props.setEnabled(true);
        props.setUseAsUsername("email");
        service = new CustomOAuth2UserService(props, userService, loginAttemptService);

        RestTemplate restTemplate = new RestTemplate();
        userInfoServer = MockRestServiceServer.bindTo(restTemplate).build();
        DefaultOAuth2UserService userInfoClient = new DefaultOAuth2UserService();
        userInfoClient.setRestOperations(restTemplate);
        Field f = CustomOAuth2UserService.class.getDeclaredField("delegate");
        f.setAccessible(true);
        ((OidcUserService) f.get(service)).setOauth2UserService(userInfoClient);
    }

    @Test
    void adfsStyle_emailInIdToken_sparseUserInfo_logsInWithoutCallingUserInfo() {
        userInfoServer.expect(never(), requestTo(USERINFO_URI));

        OidcUser user = service.loadUser(request(idTokenClaims(EMAIL), USERINFO_URI));

        assertThat(user.getName()).isEqualTo(EMAIL);
        userInfoServer.verify();
    }

    @Test
    void emailOnlyFromUserInfo_stillCallsUserInfoAndLogsIn() {
        userInfoServer
                .expect(once(), requestTo(USERINFO_URI))
                .andRespond(
                        withSuccess(
                                "{\"sub\":\"abc-123\",\"email\":\"" + EMAIL + "\"}",
                                MediaType.APPLICATION_JSON));

        OidcUser user = service.loadUser(request(idTokenClaims(null), USERINFO_URI));

        assertThat(user.getName()).isEqualTo(EMAIL);
        userInfoServer.verify();
    }

    @Test
    void emailMissingFromIdTokenAndUserInfo_rejectsLogin() {
        userInfoServer
                .expect(once(), requestTo(USERINFO_URI))
                .andRespond(withSuccess("{\"sub\":\"abc-123\"}", MediaType.APPLICATION_JSON));

        OidcUserRequest request = request(idTokenClaims(null), USERINFO_URI);

        assertThrows(OAuth2AuthenticationException.class, () -> service.loadUser(request));
        userInfoServer.verify();
    }

    @Test
    void registrationClaimInIdToken_applicationClaimOnlyInUserInfo_stillCallsUserInfo() {
        userInfoServer
                .expect(once(), requestTo(USERINFO_URI))
                .andRespond(
                        withSuccess(
                                "{\"sub\":\"abc-123\",\"preferred_username\":\"fernando\",\"email\":\""
                                        + EMAIL
                                        + "\"}",
                                MediaType.APPLICATION_JSON));
        Map<String, Object> claims = idTokenClaims(null);
        claims.put("preferred_username", "fernando");

        OidcUser user = service.loadUser(request(claims, USERINFO_URI, "preferred_username"));

        assertThat(user.getName()).isEqualTo(EMAIL);
        userInfoServer.verify();
    }

    @Test
    void registrationAndApplicationClaimsBothInIdToken_skipsUserInfo() {
        userInfoServer.expect(never(), requestTo(USERINFO_URI));
        Map<String, Object> claims = idTokenClaims(EMAIL);
        claims.put("preferred_username", "fernando");

        OidcUser user = service.loadUser(request(claims, USERINFO_URI, "preferred_username"));

        assertThat(user.getName()).isEqualTo(EMAIL);
        userInfoServer.verify();
    }

    @Test
    void emptyUsernameClaim_rejectedAsInvalidUsername() {
        userInfoServer.expect(never(), requestTo(USERINFO_URI));
        OidcUserRequest request = request(idTokenClaims(" "), USERINFO_URI);

        OAuth2AuthenticationException e =
                assertThrows(OAuth2AuthenticationException.class, () -> service.loadUser(request));
        assertThat(e.getError().getErrorCode()).isEqualTo("invalidUsername");
    }

    @Test
    void nonStringUsernameClaim_rejectedAsInvalidUsername() {
        userInfoServer.expect(never(), requestTo(USERINFO_URI));
        Map<String, Object> claims = idTokenClaims(null);
        claims.put("email", List.of("a@example.com", "b@example.com"));

        OAuth2AuthenticationException e =
                assertThrows(
                        OAuth2AuthenticationException.class,
                        () -> service.loadUser(request(claims, USERINFO_URI)));
        assertThat(e.getError().getErrorCode()).isEqualTo("invalidUsername");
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
