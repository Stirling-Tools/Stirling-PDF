package stirling.software.proprietary.security.saml2;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.savedrequest.HttpSessionRequestCache;

import jakarta.servlet.http.Cookie;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.exception.UserLimitExceededException;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;

class SamlRedirectTest {
    @ParameterizedTest
    @ValueSource(
            strings = {
                "//attacker.example/callback",
                "/\\attacker.example/callback",
                "/%2f%2fattacker.example/callback",
                "/auth/callback#redirect",
                "/%0d%0aLocation:evil",
                "%"
            })
    void untrustedHeadersAndCookiesCannotReceiveTheToken(String path) throws Exception {
        assertThat(login(null, path, false)).isEqualTo("/auth/callback#access_token=test-token");
    }

    @Test
    void configuredFrontendAndLocalCallbackRemainSupported() throws Exception {
        assertThat(login("https://app.example", "/app/auth/callback", false))
                .isEqualTo("https://app.example/app/auth/callback#access_token=test-token");
        assertThat(login(null, "/app/auth/callback", false))
                .isEqualTo("/app/auth/callback#access_token=test-token");
    }

    @Test
    void deniedUsersStayOnTheApplicationOrigin() throws Exception {
        assertThat(login(null, "//attacker.example", true))
                .isEqualTo("/login?errorOAuth=saml2RequiresLicense");
    }

    @ParameterizedTest
    @CsvSource({
        "true, true, oAuth2AdminBlockedUser",
        "true, false, oAuth2AdminBlockedUser",
        "false, false, oAuth2AutoCreateDisabled"
    })
    void unknownUsersGetTheMatchingRejection(
            boolean blockRegistration, boolean autoCreateUser, String errorCode) throws Exception {
        var properties = new ApplicationProperties();
        var saml2 = properties.getSecurity().getSaml2();
        saml2.setBlockRegistration(blockRegistration);
        saml2.setAutoCreateUser(autoCreateUser);
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(true);
        var users = mock(UserService.class);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        saml2,
                        users,
                        mock(JwtServiceInterface.class),
                        eligibility,
                        properties);
        var principal =
                new CustomSaml2AuthenticatedPrincipal(
                        "new-user", Map.of(), "name", List.of(), "signed-response");
        var authentication =
                UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of());
        var response = new MockHttpServletResponse();
        handler.onAuthenticationSuccess(new MockHttpServletRequest(), response, authentication);
        assertThat(response.getRedirectedUrl()).isEqualTo("/login?errorOAuth=" + errorCode);
        verify(users, never()).processSSOPostLogin(any(), any(), any(), anyBoolean(), any());
    }

    @Test
    void rejectionKeepsTheContextPathAndEndsTheSession() throws Exception {
        var properties = new ApplicationProperties();
        var saml2 = properties.getSecurity().getSaml2();
        saml2.setAutoCreateUser(true);
        var users = mock(UserService.class);
        when(users.isUsernameValid("bad user")).thenReturn(false);
        var request = new MockHttpServletRequest();
        request.setContextPath("/pdf");
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        var response = new MockHttpServletResponse();

        handler(properties, users).onAuthenticationSuccess(request, response, auth("bad user"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/pdf/login?errorOAuth=invalidUsername");
        assertThat(session.isInvalid()).isTrue();
        verify(users, never()).processSSOPostLogin(any(), any(), any(), anyBoolean(), any());
    }

    @Test
    void rejectionKeepsTheContextPathUnderAConfiguredFrontendOrigin() throws Exception {
        var properties = new ApplicationProperties();
        properties.getSystem().setFrontendUrl("https://app.example/");
        properties.getSecurity().getSaml2().setAutoCreateUser(true);
        var users = mock(UserService.class);
        when(users.isUsernameValid("bad user")).thenReturn(false);
        var request = new MockHttpServletRequest();
        request.setContextPath("/pdf");
        var response = new MockHttpServletResponse();

        handler(properties, users).onAuthenticationSuccess(request, response, auth("bad user"));

        assertThat(response.getRedirectedUrl())
                .isEqualTo("https://app.example/pdf/login?errorOAuth=invalidUsername");
    }

    @Test
    void lockedAccountIsSentToTheLoginPageWithItsError() throws Exception {
        var properties = new ApplicationProperties();
        var users = mock(UserService.class);
        when(users.usernameExistsIgnoreCase("user")).thenReturn(true);
        var attempts = mock(LoginAttemptService.class);
        when(attempts.isBlocked("user")).thenReturn(true);
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(true);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        attempts,
                        properties.getSecurity().getSaml2(),
                        users,
                        mock(JwtServiceInterface.class),
                        eligibility,
                        properties);
        var request = new MockHttpServletRequest();
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        var response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, auth("user"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?errorOAuth=locked");
        assertThat(session.isInvalid()).isTrue();
        verify(users, never()).processSSOPostLogin(any(), any(), any(), anyBoolean(), any());
    }

    @ParameterizedTest
    @CsvSource({
        "true, true, false, false, userAlreadyExistsWeb",
        "true, false, false, true, userIsDisabled",
        "false, false, true, false, maxUsersReached"
    })
    void savedRequestDoesNotSkipTheAccountChecks(
            boolean exists,
            boolean hasPassword,
            boolean overLimit,
            boolean disabled,
            String errorCode)
            throws Exception {
        var properties = new ApplicationProperties();
        properties.getSecurity().getSaml2().setAutoCreateUser(true);
        var users = mock(UserService.class);
        when(users.usernameExistsIgnoreCase("user")).thenReturn(exists);
        when(users.hasPassword("user")).thenReturn(hasPassword);
        when(users.isUserDisabled("user")).thenReturn(disabled);
        when(users.isUsernameValid("user")).thenReturn(true);
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(true);
        when(eligibility.wouldExceedLimit(1)).thenReturn(overLimit);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        properties.getSecurity().getSaml2(),
                        users,
                        mock(JwtServiceInterface.class),
                        eligibility,
                        properties);
        var request = new MockHttpServletRequest("GET", "/api/v1/info/status");
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        new HttpSessionRequestCache().saveRequest(request, new MockHttpServletResponse());
        var response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, auth("user"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?errorOAuth=" + errorCode);
        assertThat(session.isInvalid()).isTrue();
    }

    @ParameterizedTest
    @CsvSource({"'', /", "/pdf, /pdf"})
    void rejectionDeletesTheRememberMeCookie(String contextPath, String cookiePath)
            throws Exception {
        var properties = new ApplicationProperties();
        properties.getSecurity().getSaml2().setAutoCreateUser(true);
        var request = new MockHttpServletRequest();
        request.setContextPath(contextPath);
        var response = new MockHttpServletResponse();

        handler(properties, mock(UserService.class))
                .onAuthenticationSuccess(request, response, auth("bad user"));

        Cookie rememberMe = response.getCookie("remember-me");
        assertThat(rememberMe).isNotNull();
        assertThat(rememberMe.getMaxAge()).isZero();
        assertThat(rememberMe.getPath()).isEqualTo(cookiePath);
    }

    @ParameterizedTest
    @CsvSource({
        "tauri, /pdf/auth/callback/tauri?errorOAuth=invalidUsername",
        "tauri:a&b=c, /pdf/auth/callback/tauri?errorOAuth=invalidUsername&nonce=a%26b%3Dc"
    })
    void desktopRejectionReturnsToTheDesktopCallback(String relayState, String expected)
            throws Exception {
        var properties = new ApplicationProperties();
        properties.getSystem().setFrontendUrl("https://app.example");
        properties.getSecurity().getSaml2().setAutoCreateUser(true);
        var request = new MockHttpServletRequest();
        request.setContextPath("/pdf");
        request.setParameter("RelayState", relayState);
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        var response = new MockHttpServletResponse();

        handler(properties, mock(UserService.class))
                .onAuthenticationSuccess(request, response, auth("bad user"));

        assertThat(response.getRedirectedUrl()).isEqualTo(expected);
        assertThat(session.isInvalid()).isTrue();
    }

    @Test
    void losingTheLastSeatDuringCreationReturnsToTheLoginPage() throws Exception {
        var properties = new ApplicationProperties();
        properties.getSecurity().getSaml2().setAutoCreateUser(true);
        var users = mock(UserService.class);
        when(users.isUsernameValid("user")).thenReturn(true);
        doThrow(new UserLimitExceededException(5, 5))
                .when(users)
                .processSSOPostLogin(any(), any(), any(), anyBoolean(), any());
        var request = new MockHttpServletRequest();
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        var response = new MockHttpServletResponse();

        handler(properties, users).onAuthenticationSuccess(request, response, auth("user"));

        assertThat(response.getRedirectedUrl()).isEqualTo("/login?errorOAuth=maxUsersReached");
        assertThat(session.isInvalid()).isTrue();
    }

    private static CustomSaml2AuthenticationSuccessHandler handler(
            ApplicationProperties properties, UserService users) {
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(true);
        return new CustomSaml2AuthenticationSuccessHandler(
                mock(LoginAttemptService.class),
                properties.getSecurity().getSaml2(),
                users,
                mock(JwtServiceInterface.class),
                eligibility,
                properties);
    }

    private static Authentication auth(String username) {
        var principal =
                new CustomSaml2AuthenticatedPrincipal(
                        username, Map.of(), "name", List.of(), "signed-response");
        return UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of());
    }

    @Test
    void desktopRelayStateGetsTheDesktopTokenLifetime() throws Exception {
        var properties = new ApplicationProperties();
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(true);
        var jwt = mock(JwtServiceInterface.class);
        when(jwt.isJwtEnabled()).thenReturn(true);
        when(jwt.generateToken(eq("verified-user"), anyMap(), eq(43200))).thenReturn("desktop");
        var users = mock(UserService.class);
        when(users.usernameExistsIgnoreCase("verified-user")).thenReturn(true);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        properties.getSecurity().getSaml2(),
                        users,
                        jwt,
                        eligibility,
                        properties);
        var principal =
                new CustomSaml2AuthenticatedPrincipal(
                        "verified-user", Map.of(), "name", List.of(), "signed-response");
        var authentication =
                UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of());
        // The system browser completes desktop SSO, so the User-Agent is not Tauri
        var request = new MockHttpServletRequest();
        request.addHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0) Edg/131.0");
        request.setParameter("RelayState", "tauri:nonce123");
        var response = new MockHttpServletResponse();
        handler.onAuthenticationSuccess(request, response, authentication);
        assertThat(response.getRedirectedUrl()).contains("access_token=desktop");
        verify(jwt, never()).generateToken(any(Authentication.class), anyMap());
    }

    private String login(String frontend, String path, boolean denied) throws Exception {
        var properties = new ApplicationProperties();
        properties.getSystem().setFrontendUrl(frontend);
        var eligibility = mock(UserLicenseSettingsService.class);
        when(eligibility.isSamlEligible(any())).thenReturn(!denied);
        var jwt = mock(JwtServiceInterface.class);
        when(jwt.isJwtEnabled()).thenReturn(true);
        when(jwt.generateToken(any(Authentication.class), anyMap())).thenReturn("test-token");
        var users = mock(UserService.class);
        when(users.usernameExistsIgnoreCase("verified-user")).thenReturn(true);
        var handler =
                new CustomSaml2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        properties.getSecurity().getSaml2(),
                        users,
                        jwt,
                        eligibility,
                        properties);
        var principal =
                new CustomSaml2AuthenticatedPrincipal(
                        "verified-user", Map.of(), "name", List.of(), "signed-response");
        var authentication =
                UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of());
        var request = new MockHttpServletRequest();
        request.addHeader("Referer", "https://attacker.example/");
        request.addHeader("X-Forwarded-Host", "attacker.example");
        request.addHeader("X-Forwarded-Proto", "https");
        request.setServerName("attacker.example");
        request.setCookies(
                new Cookie(
                        "stirling_redirect_path", URLEncoder.encode(path, StandardCharsets.UTF_8)));
        var response = new MockHttpServletResponse();
        handler.onAuthenticationSuccess(request, response, authentication);
        return response.getRedirectedUrl();
    }
}
