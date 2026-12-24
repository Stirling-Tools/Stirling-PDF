package stirling.software.proprietary.security.oauth2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.user.DefaultOAuth2User;
import org.springframework.security.web.savedrequest.SavedRequest;

import jakarta.servlet.http.Cookie;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.accountlink.EntitlementCache;
import stirling.software.proprietary.model.UserLicenseSettings;
import stirling.software.proprietary.security.configuration.ee.KeygenLicenseVerifier.License;
import stirling.software.proprietary.security.configuration.ee.LicenseKeyChecker;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.exception.UserLimitExceededException;
import stirling.software.proprietary.security.repository.UserLicenseSettingsRepository;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;

@ExtendWith(MockitoExtension.class)
class CustomOAuth2AuthenticationSuccessHandlerTest {

    @Test
    void redirectsToTauriCallbackWhenStateMarked() throws Exception {
        LoginAttemptService loginAttemptService = mock(LoginAttemptService.class);
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserLicenseSettingsService licenseSettingsService = mock(UserLicenseSettingsService.class);

        ApplicationProperties.Security.OAUTH2 oauth2Props =
                new ApplicationProperties.Security.OAUTH2();
        oauth2Props.setAutoCreateUser(true);
        oauth2Props.setBlockRegistration(false);

        ApplicationProperties applicationProperties = new ApplicationProperties();
        ApplicationProperties.Security securityProperties = new ApplicationProperties.Security();
        securityProperties.setOauth2(oauth2Props);
        applicationProperties.setSecurity(securityProperties);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        loginAttemptService,
                        oauth2Props,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        applicationProperties);

        when(userService.usernameExistsIgnoreCase("user")).thenReturn(false);
        org.mockito.Mockito.lenient()
                .when(userService.isUsernameValid(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(true);
        when(userService.isUserDisabled("user")).thenReturn(false);
        when(jwtService.isJwtEnabled()).thenReturn(true);
        when(jwtService.generateToken(
                        org.mockito.Mockito.any(
                                org.springframework.security.core.Authentication.class),
                        org.mockito.Mockito.anyMap()))
                .thenReturn("jwt");

        Map<String, Object> attributes = Map.of("sub", "provider-sub", "name", "user");
        DefaultOAuth2User oauthUser =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")), attributes, "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(oauthUser, oauthUser.getAuthorities(), "google");

        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("");
        request.setScheme("http");
        request.setServerName("localhost");
        request.setServerPort(8080);
        request.setParameter("state", "tauri:abc");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals("/auth/callback/tauri#access_token=jwt", response.getRedirectedUrl());
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "'', '', '', /auth/callback#access_token=jwt",
                "'', https://app.example.com, '', /auth/callback#access_token=jwt",
                "https://pdf.example.com/, '', '',"
                        + " https://pdf.example.com/auth/callback#access_token=jwt",
                "https://api.example.com, https://app.example.com/, '',"
                        + " https://app.example.com/auth/callback#access_token=jwt",
                "https://example.com/pdf, '', '',"
                        + " https://example.com/pdf/auth/callback#access_token=jwt",
                "https://example.com/pdf, '', /pdf/auth/callback,"
                        + " https://example.com/pdf/auth/callback#access_token=jwt"
            },
            emptyValue = "")
    void postLoginRedirectUsesRedirectBaseUrlWhenSet(
            String redirectBaseUrl, String frontendUrl, String cookiePath, String expected)
            throws Exception {
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        ApplicationProperties applicationProperties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2Props =
                applicationProperties.getSecurity().getOauth2();
        oauth2Props.setRedirectBaseUrl(redirectBaseUrl);
        applicationProperties.getSystem().setFrontendUrl(frontendUrl);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        oauth2Props,
                        userService,
                        jwtService,
                        mock(UserLicenseSettingsService.class),
                        applicationProperties);

        when(userService.usernameExistsIgnoreCase("user")).thenReturn(false);
        org.mockito.Mockito.lenient()
                .when(userService.isUsernameValid(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(true);
        when(userService.isUserDisabled("user")).thenReturn(false);
        when(jwtService.isJwtEnabled()).thenReturn(true);
        when(jwtService.generateToken(
                        any(org.springframework.security.core.Authentication.class),
                        org.mockito.Mockito.anyMap()))
                .thenReturn("jwt");

        DefaultOAuth2User oauthUser =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "user"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(oauthUser, oauthUser.getAuthorities(), "Microsoft");

        // What Stirling sees behind a TLS-terminating proxy that sends no X-Forwarded-* headers.
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("");
        request.setScheme("http");
        request.setServerName("hcrn-fs01");
        request.setServerPort(8080);
        if (!cookiePath.isEmpty()) {
            request.setCookies(new Cookie(TauriOAuthUtils.SPA_REDIRECT_COOKIE, cookiePath));
        }
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals(expected, response.getRedirectedUrl());
    }

    @ParameterizedTest
    @CsvSource({"true", "false"})
    void localPasswordAccountIsRefusedRegardlessOfAutoCreateUser(boolean autoCreateUser)
            throws Exception {
        LoginAttemptService loginAttemptService = mock(LoginAttemptService.class);
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserLicenseSettingsService licenseSettingsService = mock(UserLicenseSettingsService.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(autoCreateUser);
        oauth2.setBlockRegistration(false);

        when(userService.usernameExistsIgnoreCase("admin")).thenReturn(true);
        when(userService.isUserDisabled("admin")).thenReturn(false);
        when(userService.hasPassword("admin")).thenReturn(true);
        when(userService.isSsoAuthenticationTypeByUsername("admin")).thenReturn(false);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        loginAttemptService,
                        oauth2,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "admin"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("/stirling");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals(
                "/stirling/logout?oAuth2AuthenticationErrorWeb=true", response.getRedirectedUrl());
        verify(userService, never())
                .processSSOPostLogin(anyString(), anyString(), anyString(), anyBoolean(), any());
        verifyNoInteractions(jwtService);
    }

    @Test
    void oidcLoginMatchingLocalPasswordAccountIsRefusedByClaimValue() throws Exception {
        LoginAttemptService loginAttemptService = mock(LoginAttemptService.class);
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserLicenseSettingsService licenseSettingsService = mock(UserLicenseSettingsService.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(true);
        oauth2.setBlockRegistration(false);

        when(userService.usernameExistsIgnoreCase("jane@example.com")).thenReturn(true);
        when(userService.isUserDisabled("jane@example.com")).thenReturn(false);
        when(userService.hasPassword("jane@example.com")).thenReturn(true);
        when(userService.isSsoAuthenticationTypeByUsername("jane@example.com")).thenReturn(false);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        loginAttemptService,
                        oauth2,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        properties);
        OidcIdToken idToken =
                new OidcIdToken(
                        "raw-token",
                        Instant.now(),
                        Instant.now().plusSeconds(300),
                        Map.of("sub", "provider-sub", "email", "jane@example.com"));
        DefaultOidcUser principal =
                new DefaultOidcUser(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")), idToken, "email");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "keycloak");
        MockHttpServletRequest request = new MockHttpServletRequest();
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals("/logout?oAuth2AuthenticationErrorWeb=true", response.getRedirectedUrl());
        verify(userService, never()).hasPassword("email");
        verify(userService, never())
                .processSSOPostLogin(anyString(), anyString(), anyString(), anyBoolean(), any());
        verifyNoInteractions(jwtService);
    }

    @ParameterizedTest
    @CsvSource({
        "NORMAL, 4, false, false, true",
        "NORMAL, 5, false, false, false",
        "NORMAL, 5, false, true, false",
        "NORMAL, 5, true, false, true",
        "SERVER, 100, false, false, true",
        "SERVER, 100, true, false, true",
        "ENTERPRISE, 9, false, false, true",
        "ENTERPRISE, 10, false, false, false",
        "ENTERPRISE, 10, false, true, false",
        "ENTERPRISE, 10, true, false, true"
    })
    void oauthIsFreeAcrossLicensesButUserLimitsStillApply(
            License license,
            long userCount,
            boolean existingUser,
            boolean savedRequest,
            boolean allowed)
            throws Exception {
        LoginAttemptService loginAttemptService = mock(LoginAttemptService.class);
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserLicenseSettingsRepository repository = mock(UserLicenseSettingsRepository.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<LicenseKeyChecker> checkerProvider = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<EntitlementCache> entitlementProvider = mock(ObjectProvider.class);
        LicenseKeyChecker checker = mock(LicenseKeyChecker.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(true);
        oauth2.setBlockRegistration(false);

        UserLicenseSettingsService licenseSettingsService =
                new UserLicenseSettingsService(
                        repository, userService, properties, checkerProvider, entitlementProvider);
        when(userService.usernameExistsIgnoreCase("user")).thenReturn(existingUser);
        org.mockito.Mockito.lenient()
                .when(userService.isUsernameValid(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(true);
        if (!existingUser) {
            UserLicenseSettings settings = new UserLicenseSettings();
            settings.setGrandfatheredUserCount(5);
            settings.setLicenseMaxUsers(license == License.ENTERPRISE ? 10 : 0);
            when(repository.findSettings()).thenReturn(Optional.of(settings));
            licenseSettingsService.validateSettingsIntegrity();
            when(userService.getTotalUsersCount()).thenReturn(userCount);
            when(checkerProvider.getIfAvailable()).thenReturn(checker);
            when(checker.getLicenseKeyResult()).thenReturn(license);
        }

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        loginAttemptService,
                        oauth2,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "user"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("/stirling");
        if (savedRequest) {
            request.getSession()
                    .setAttribute("SPRING_SECURITY_SAVED_REQUEST", mock(SavedRequest.class));
        }
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        if (allowed) {
            assertEquals("/stirling/", response.getRedirectedUrl());
            verify(userService)
                    .processSSOPostLogin(
                            "user", "provider-sub", "google", true, AuthenticationType.OAUTH2);
        } else {
            assertEquals("/stirling/logout?maxUsersReached=true", response.getRedirectedUrl());
            verify(userService, never())
                    .processSSOPostLogin(
                            anyString(), anyString(), anyString(), anyBoolean(), any());
            verifyNoInteractions(jwtService);
        }
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "false, false, false, '', oAuth2AutoCreateDisabled",
                "true, false, false, '', oAuth2AutoCreateDisabled",
                "true, true, false, '', oAuth2AdminBlockedUser",
                "true, true, true, '', maxUsersReached",
                "false, false, false, tauri:state:nonce, oAuth2AutoCreateDisabled",
                "true, false, false, tauri:state:nonce, oAuth2AutoCreateDisabled",
                "true, true, false, tauri:state:nonce, oAuth2AdminBlockedUser",
                "true, true, true, tauri:state:nonce, maxUsersReached",
                "true, false, false, tauri:state:nonce+value, oAuth2AutoCreateDisabled",
                "true, false, false, tauri:state://evil.example/?next=%2F%2Fevil&x=1#fragment, oAuth2AutoCreateDisabled"
            },
            emptyValue = "")
    void newUserIsSentToLoginErrorBeforeSavedRequest(
            boolean savedRequest,
            boolean blockRegistration,
            boolean exceedsLimit,
            String state,
            String expectedError)
            throws Exception {
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserLicenseSettingsService licenseSettingsService = mock(UserLicenseSettingsService.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(false);
        oauth2.setBlockRegistration(blockRegistration);
        when(userService.usernameExistsIgnoreCase("user")).thenReturn(false);
        when(licenseSettingsService.wouldExceedLimit(1)).thenReturn(exceedsLimit);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        oauth2,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "user"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("/stirling");
        if (!state.isEmpty()) {
            request.setParameter("state", state);
        }
        if (savedRequest) {
            SavedRequest saved = mock(SavedRequest.class);
            lenient()
                    .when(saved.getRedirectUrl())
                    .thenReturn("http://localhost:8080/stirling/protected");
            request.getSession().setAttribute("SPRING_SECURITY_SAVED_REQUEST", saved);
        }
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        URI redirect = URI.create(response.getRedirectedUrl());
        assertEquals(null, redirect.getScheme());
        assertEquals(null, redirect.getRawAuthority());
        assertEquals(null, redirect.getFragment());
        assertEquals("/stirling/logout", redirect.getPath());
        String[] query = redirect.getRawQuery().split("&");
        assertEquals(expectedError + "=true", query[0]);
        if (!state.isEmpty()) {
            assertEquals(2, query.length);
            assertEquals("state=" + state, URLDecoder.decode(query[1], StandardCharsets.UTF_8));
        } else {
            assertEquals(1, query.length);
        }
        verify(userService, never())
                .processSSOPostLogin(anyString(), anyString(), anyString(), anyBoolean(), any());
        verifyNoInteractions(jwtService);
    }

    @Test
    void desktopTokenReturnsToTheBackendWhenAFrontendOriginIsSet() throws Exception {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getOauth2().setRedirectBaseUrl("https://api.example.com");
        properties.getSystem().setFrontendUrl("https://app.example.com");
        UserService userService = mock(UserService.class);
        when(userService.usernameExistsIgnoreCase("user")).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        when(jwtService.isJwtEnabled()).thenReturn(true);
        lenient()
                .when(
                        jwtService.generateToken(
                                any(org.springframework.security.core.Authentication.class),
                                org.mockito.Mockito.anyMap()))
                .thenReturn("jwt");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setParameter("state", "tauri:abc:nonce");
        MockHttpServletResponse response = new MockHttpServletResponse();

        refusalHandler(properties, userService, jwtService, mock(LoginAttemptService.class))
                .onAuthenticationSuccess(request, response, googleUser());

        assertEquals(
                "https://api.example.com/auth/callback/tauri#access_token=jwt&nonce=nonce",
                response.getRedirectedUrl());
    }

    @Test
    void lockedAccountIsRefusedAndItsSessionEnded() throws Exception {
        LoginAttemptService loginAttemptService = mock(LoginAttemptService.class);
        when(loginAttemptService.isBlocked("user")).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        UserService userService = mock(UserService.class);
        when(userService.usernameExistsIgnoreCase("user")).thenReturn(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        MockHttpSession session = new MockHttpSession();
        request.setSession(session);
        MockHttpServletResponse response = new MockHttpServletResponse();
        SecurityContextHolder.getContext().setAuthentication(googleUser());

        refusalHandler(new ApplicationProperties(), userService, jwtService, loginAttemptService)
                .onAuthenticationSuccess(request, response, googleUser());

        assertEquals("/logout?errorOAuth=locked", response.getRedirectedUrl());
        assertTrue(session.isInvalid());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
        verifyNoInteractions(jwtService);
    }

    @Test
    void losingTheLastSeatDuringCreationIsReported() throws Exception {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSecurity().getOauth2().setAutoCreateUser(true);
        UserService userService = mock(UserService.class);
        when(userService.isUsernameValid("user")).thenReturn(true);
        doThrow(new UserLimitExceededException(5, 5))
                .when(userService)
                .processSSOPostLogin(any(), any(), any(), anyBoolean(), any());
        MockHttpServletRequest request = new MockHttpServletRequest();
        MockHttpServletResponse response = new MockHttpServletResponse();

        refusalHandler(
                        properties,
                        userService,
                        mock(JwtServiceInterface.class),
                        mock(LoginAttemptService.class))
                .onAuthenticationSuccess(request, response, googleUser());

        assertEquals("/logout?maxUsersReached=true", response.getRedirectedUrl());
    }

    private static CustomOAuth2AuthenticationSuccessHandler refusalHandler(
            ApplicationProperties properties,
            UserService userService,
            JwtServiceInterface jwtService,
            LoginAttemptService loginAttemptService) {
        return new CustomOAuth2AuthenticationSuccessHandler(
                loginAttemptService,
                properties.getSecurity().getOauth2(),
                userService,
                jwtService,
                mock(UserLicenseSettingsService.class),
                properties);
    }

    private static OAuth2AuthenticationToken googleUser() {
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "user"),
                        "name");
        return new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
    }

    @Test
    void newUserWithInvalidUsernameIsRejectedBeforeAnyTokenIsIssued() throws Exception {
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(true);
        oauth2.setBlockRegistration(false);
        when(userService.usernameExistsIgnoreCase("d'an@example.com")).thenReturn(false);
        when(userService.isUsernameValid("d'an@example.com")).thenReturn(false);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        oauth2,
                        userService,
                        jwtService,
                        mock(UserLicenseSettingsService.class),
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "email", "d'an@example.com"),
                        "email");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "authelia");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals("/logout?invalidUsername=true", response.getRedirectedUrl());
        verify(userService, never())
                .processSSOPostLogin(anyString(), anyString(), anyString(), anyBoolean(), any());
        verifyNoInteractions(jwtService);
    }

    @Test
    void existingSsoUserCanFollowSavedRequestWithAutoCreateDisabled() throws Exception {
        UserService userService = mock(UserService.class);
        lenient().when(userService.isUsernameValid(anyString())).thenReturn(true);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(false);
        oauth2.setBlockRegistration(true);
        when(userService.usernameExistsIgnoreCase("user")).thenReturn(true);
        when(userService.isSsoAuthenticationTypeByUsername("user")).thenReturn(true);
        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        oauth2,
                        userService,
                        jwtService,
                        mock(UserLicenseSettingsService.class),
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "user"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("/stirling");
        SavedRequest saved = mock(SavedRequest.class);
        when(saved.getRedirectUrl()).thenReturn("http://localhost:8080/stirling/protected");
        request.getSession().setAttribute("SPRING_SECURITY_SAVED_REQUEST", saved);
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals("http://localhost:8080/stirling/protected", response.getRedirectedUrl());
        verifyNoInteractions(jwtService);
    }

    @ParameterizedTest
    @CsvSource({
        "false, true, /stirling/logout?oAuth2AutoCreateDisabled=true",
        "true, false, /stirling/logout?invalidUsername=true"
    })
    void newUserWithoutAccountIsRefusedInsteadOfGettingDeadToken(
            boolean autoCreateUser, boolean usernameValid, String expected) throws Exception {
        UserService userService = mock(UserService.class);
        JwtServiceInterface jwtService = mock(JwtServiceInterface.class);
        ApplicationProperties properties = new ApplicationProperties();
        ApplicationProperties.Security.OAUTH2 oauth2 = properties.getSecurity().getOauth2();
        oauth2.setAutoCreateUser(autoCreateUser);
        oauth2.setBlockRegistration(false);

        when(userService.usernameExistsIgnoreCase("New User")).thenReturn(false);
        when(userService.isUserDisabled("New User")).thenReturn(false);
        org.mockito.Mockito.lenient()
                .when(userService.isUsernameValid("New User"))
                .thenReturn(usernameValid);

        CustomOAuth2AuthenticationSuccessHandler handler =
                new CustomOAuth2AuthenticationSuccessHandler(
                        mock(LoginAttemptService.class),
                        oauth2,
                        userService,
                        jwtService,
                        mock(UserLicenseSettingsService.class),
                        properties);
        DefaultOAuth2User principal =
                new DefaultOAuth2User(
                        List.of(new SimpleGrantedAuthority("ROLE_USER")),
                        Map.of("sub", "provider-sub", "name", "New User"),
                        "name");
        OAuth2AuthenticationToken authentication =
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "keycloak");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setContextPath("/stirling");
        MockHttpServletResponse response = new MockHttpServletResponse();

        handler.onAuthenticationSuccess(request, response, authentication);

        assertEquals(expected, response.getRedirectedUrl());
        verify(userService, never())
                .processSSOPostLogin(anyString(), anyString(), anyString(), anyBoolean(), any());
        verifyNoInteractions(jwtService);
    }
}
