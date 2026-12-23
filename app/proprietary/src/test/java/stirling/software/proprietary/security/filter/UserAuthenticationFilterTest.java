package stirling.software.proprietary.security.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.session.SessionInformation;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService.ApiKeyAuthentication;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.session.SessionPersistentRegistry;

@ExtendWith(MockitoExtension.class)
@DisplayName("UserAuthenticationFilter")
class UserAuthenticationFilterTest {

    @Mock private UserService userService;
    @Mock private ApiKeyAuthenticationService apiKeyAuthenticationService;
    @Mock private SessionPersistentRegistry sessionPersistentRegistry;

    private ApplicationProperties.Security securityProp;
    private MockHttpServletRequest request;
    private MockHttpServletResponse response;
    private MockFilterChain filterChain;

    @BeforeEach
    void setUp() {
        securityProp = new ApplicationProperties.Security();
        request = new MockHttpServletRequest();
        response = new MockHttpServletResponse();
        filterChain = new MockFilterChain();
        SecurityContextHolder.clearContext();
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private UserAuthenticationFilter filter(boolean loginEnabled) {
        return new UserAuthenticationFilter(
                securityProp,
                userService,
                apiKeyAuthenticationService,
                sessionPersistentRegistry,
                loginEnabled);
    }

    private static User enabledUser(String username) {
        User user = new User();
        user.setUsername(username);
        user.setEnabled(true);
        return user;
    }

    @Nested
    @DisplayName("login disabled")
    class LoginDisabled {

        @Test
        @DisplayName("passes through without any authentication checks")
        void passesThroughWhenLoginDisabled() throws Exception {
            request.setRequestURI("/api/v1/anything");

            filter(false).doFilter(request, response, filterChain);

            assertThat(filterChain.getRequest()).isSameAs(request);
            verifyNoInteractions(userService);
            verifyNoInteractions(sessionPersistentRegistry);
        }
    }

    @Nested
    @DisplayName("API key authentication")
    class ApiKey {

        @Test
        @DisplayName("authenticates a request carrying a valid X-API-KEY")
        void validApiKeyAuthenticates() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            request.addHeader("X-API-KEY", "good-key");
            User user = enabledUser("api-user");
            user.addAuthority(
                    new stirling.software.proprietary.security.model.Authority("ROLE_USER", user));
            when(apiKeyAuthenticationService.authenticate("good-key"))
                    .thenReturn(
                            Optional.of(
                                    new ApiKeyAuthentication(
                                            user, "Prod (sk_demo0000)", user.getAuthorities())));
            when(userService.findByUsernameIgnoreCase("api-user")).thenReturn(Optional.of(user));

            filter(true).doFilter(request, response, filterChain);

            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(ApiKeyAuthenticationToken.class);
            assertThat(filterChain.getRequest()).isSameAs(request);
            verify(sessionPersistentRegistry, never()).recordActivity(any());
        }

        @Test
        @DisplayName("rejects an unknown X-API-KEY with 401")
        void invalidApiKeyRejected() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            request.addHeader("X-API-KEY", "bad-key");
            when(apiKeyAuthenticationService.authenticate("bad-key")).thenReturn(Optional.empty());

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(response.getContentAsString()).contains("Invalid API Key");
            assertThat(filterChain.getRequest()).isNull();
        }
    }

    @Nested
    @DisplayName("unauthenticated requests")
    class Unauthenticated {

        @Test
        @DisplayName("allows a public auth endpoint through")
        void publicEndpointPassesThrough() throws Exception {
            request.setRequestURI("/api/v1/auth/login");

            filter(true).doFilter(request, response, filterChain);

            assertThat(filterChain.getRequest()).isSameAs(request);
            assertThat(response.getStatus()).isEqualTo(200);
        }

        @Test
        @DisplayName("returns 401 JSON for a protected endpoint with no credentials")
        void protectedEndpointReturns401() throws Exception {
            request.setRequestURI("/api/v1/some/protected");

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(response.getContentType()).contains("application/json");
            assertThat(response.getContentAsString()).contains("Authentication required");
            assertThat(filterChain.getRequest()).isNull();
        }
    }

    @Nested
    @DisplayName("authenticated requests")
    class Authenticated {

        @Test
        @DisplayName("passes through an enabled, existing user")
        void enabledExistingUserPasses() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            User user = enabledUser("alice");
            setAuthentication(user, "alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));

            filter(true).doFilter(request, response, filterChain);

            assertThat(filterChain.getRequest()).isSameAs(request);
            assertThat(response.getStatus()).isEqualTo(200);
            // Sessions are only needed to expire a rejected user, so the happy path must not read
            // them, and one lookup must answer both existence and enablement.
            verify(sessionPersistentRegistry, never()).getAllSessions(any(), anyBoolean());
            verify(userService).findByUsernameIgnoreCase("alice");
        }

        @Test
        @DisplayName("records the signed-in user's activity for the admin roster")
        void recordsActivityForSignedInUser() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            User user = enabledUser("alice");
            setAuthentication(user, "alice");
            when(userService.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user));

            filter(true).doFilter(request, response, filterChain);

            verify(sessionPersistentRegistry).recordActivity(user);
        }

        @Test
        @DisplayName("returns 401 and clears context when user no longer exists")
        void nonExistentUserReturns401() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            User user = enabledUser("ghost");
            setAuthentication(user, "ghost");
            when(userService.findByUsernameIgnoreCase("ghost")).thenReturn(Optional.empty());
            SessionInformation sessionInfo =
                    new SessionInformation(user, "sess-1", new java.util.Date());
            when(sessionPersistentRegistry.getAllSessions(any(), anyBoolean()))
                    .thenReturn(List.of(sessionInfo));

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(response.getContentAsString()).contains("Invalid credentials");
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            verify(sessionPersistentRegistry).expireSession("sess-1");
        }

        @Test
        @DisplayName("returns 403 and clears context when user is disabled")
        void disabledUserReturns403() throws Exception {
            request.setRequestURI("/api/v1/some/protected");
            User user = enabledUser("blocked");
            setAuthentication(user, "blocked");
            user.setEnabled(false);
            when(userService.findByUsernameIgnoreCase("blocked")).thenReturn(Optional.of(user));
            when(sessionPersistentRegistry.getAllSessions(any(), anyBoolean()))
                    .thenReturn(List.of());

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(403);
            assertThat(response.getContentAsString()).contains("User account is disabled");
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            verify(sessionPersistentRegistry, never()).recordActivity(any());
        }

        @Test
        @DisplayName("refuses a disabled user's session bootstrap on /auth/me")
        void disabledUserRefusedOnAuthMe() throws Exception {
            request.setMethod("GET");
            request.setRequestURI("/api/v1/auth/me");
            User user = enabledUser("blocked");
            setAuthentication(user, "blocked");
            user.setEnabled(false);
            when(userService.findByUsernameIgnoreCase("blocked")).thenReturn(Optional.of(user));
            when(sessionPersistentRegistry.getAllSessions(any(), anyBoolean()))
                    .thenReturn(List.of());

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(403);
            assertThat(filterChain.getRequest()).isNull();
        }

        @Test
        @DisplayName("refuses a deleted user's session bootstrap on /auth/me")
        void deletedUserRefusedOnAuthMe() throws Exception {
            request.setMethod("GET");
            request.setRequestURI("/api/v1/auth/me");
            User user = enabledUser("ghost");
            setAuthentication(user, "ghost");
            when(userService.findByUsernameIgnoreCase("ghost")).thenReturn(Optional.empty());
            when(sessionPersistentRegistry.getAllSessions(any(), anyBoolean()))
                    .thenReturn(List.of());

            filter(true).doFilter(request, response, filterChain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(filterChain.getRequest()).isNull();
        }

        private void setAuthentication(User principal, String name) {
            UsernamePasswordAuthenticationToken auth =
                    new UsernamePasswordAuthenticationToken(
                            principal, null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
            SecurityContextHolder.getContext().setAuthentication(auth);
        }
    }

    @Nested
    @DisplayName("shouldNotFilter")
    class ShouldNotFilter {

        @Test
        @DisplayName("skips static resources on GET")
        void skipsStaticResourceOnGet() {
            request.setMethod("GET");
            request.setRequestURI("/favicon.ico");

            assertThat(filter(true).shouldNotFilter(request)).isTrue();
        }

        @Test
        @DisplayName("skips configured public API endpoints")
        void skipsPublicApiEndpoint() {
            request.setMethod("POST");
            request.setRequestURI("/api/v1/auth/login");

            assertThat(filter(true).shouldNotFilter(request)).isTrue();
        }

        @Test
        @DisplayName("skips the anonymous MCP OAuth endpoints but not the consent API")
        void skipsMcpOAuthPublicEndpointsOnly() {
            request.setMethod("POST");
            request.setRequestURI("/api/v1/mcp/oauth/token");
            assertThat(filter(true).shouldNotFilter(request)).isTrue();

            request.setRequestURI("/api/v1/mcp/oauth/register");
            assertThat(filter(true).shouldNotFilter(request)).isTrue();

            request.setRequestURI("/api/v1/mcp/oauth/authorizations");
            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("does not skip /auth/me, so account status is checked there")
        void doesNotSkipAuthMe() {
            request.setMethod("GET");
            request.setRequestURI("/api/v1/auth/me");

            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("does not skip an arbitrary protected API endpoint")
        void doesNotSkipProtectedEndpoint() {
            request.setMethod("POST");
            request.setRequestURI("/api/v1/user/admin/saveUser");

            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("does not skip a percent-encoded API path on GET")
        void doesNotSkipEncodedApiPathOnGet() {
            request.setMethod("GET");
            request.setRequestURI("/%61pi/v1/info/load/all");

            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("does not skip a percent-encoded API path under a context path")
        void doesNotSkipEncodedApiPathUnderContextPath() {
            request.setMethod("GET");
            request.setContextPath("/app");
            request.setRequestURI("/app/a%70i/v1/general/files/x.png");

            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("does not skip a malformed escape")
        void doesNotSkipMalformedEscape() {
            request.setMethod("GET");
            request.setRequestURI("/%zz");

            assertThat(filter(true).shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("still skips the frontend root on GET")
        void skipsFrontendRootOnGet() {
            request.setMethod("GET");
            request.setRequestURI("/");

            assertThat(filter(true).shouldNotFilter(request)).isTrue();
        }
    }
}
