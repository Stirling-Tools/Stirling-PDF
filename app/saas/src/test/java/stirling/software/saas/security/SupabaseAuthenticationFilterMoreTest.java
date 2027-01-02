package stirling.software.saas.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.proprietary.model.Team;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.model.exception.UserNotFoundException;
import stirling.software.saas.service.SaasTeamService;
import stirling.software.saas.service.SupabaseUserService;
import stirling.software.saas.sso.CompanySsoException;
import stirling.software.saas.sso.CompanySsoPolicy;

/**
 * Additional branch coverage for {@link SupabaseAuthenticationFilter}: public-auth and
 * already-authenticated short-circuits, shouldNotFilter, anonymous user creation and upgrade, amr
 * mapping, and the error paths in getOrCreateUser / createUser.
 */
@ExtendWith(MockitoExtension.class)
class SupabaseAuthenticationFilterMoreTest {

    @Mock private TeamService teamService;
    @Mock private UserService userService;
    @Mock private SupabaseUserService supabaseUserService;
    @Mock private SaasTeamService saasTeamService;
    @Mock private JwtDecoder jwtDecoder;

    @Mock
    private stirling.software.proprietary.security.service.ApiKeyAuthenticationService
            apiKeyAuthenticationService;

    private static final String SHARE_LINK =
            "/api/v1/storage/share-links/00dcac3a-fc7a-4989-9c4f-97745484d62f";

    private SupabaseAuthenticationFilter filter;
    private MockHttpServletRequest request;
    private MockHttpServletResponse response;
    private MockFilterChain chain;

    @BeforeEach
    void setUp() {
        SecurityContextHolder.clearContext();
        filter =
                new SupabaseAuthenticationFilter(
                        teamService,
                        userService,
                        supabaseUserService,
                        saasTeamService,
                        jwtDecoder,
                        apiKeyAuthenticationService);
        request = new MockHttpServletRequest();
        response = new MockHttpServletResponse();
        chain = new MockFilterChain();
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    // -------- helpers --------

    private User newUser(String username) {
        User u = new User();
        u.setUsername(username);
        u.setRoleName("ROLE_USER");
        u.setAuthorities(new HashSet<>());
        return u;
    }

    private SupabaseUser supabaseUser(UUID id, String email, boolean anonymous) {
        SupabaseUser u = new SupabaseUser();
        u.setId(id);
        u.setEmail(email);
        u.setAnonymous(anonymous);
        return u;
    }

    /** Full-claims JWT for a non-anonymous user with the given provider. */
    private Jwt fullJwt(UUID supabaseId, String email, boolean anonymous, String provider) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("iss", "https://example.supabase.co/auth/v1");
        claims.put("sub", supabaseId.toString());
        claims.put("aud", List.of("authenticated"));
        claims.put("exp", Instant.now().plusSeconds(3600).getEpochSecond());
        claims.put("iat", Instant.now().getEpochSecond());
        claims.put("role", "authenticated");
        claims.put("aal", "aal1");
        claims.put("session_id", "sess-" + supabaseId);
        claims.put("is_anonymous", anonymous);
        if (!anonymous) {
            claims.put("email", email);
            if (provider != null) {
                claims.put("app_metadata", Map.of("provider", provider));
            }
        }
        return new Jwt(
                "token",
                Instant.now(),
                Instant.now().plusSeconds(3600),
                Map.of("alg", "HS256"),
                claims);
    }

    private void bearer(String token) {
        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer " + token);
    }

    @Nested
    @DisplayName("doFilterInternal short-circuits")
    class ShortCircuits {

        @Test
        @DisplayName("public auth endpoint passes through without decoding")
        void publicAuthEndpointPassesThrough() throws Exception {
            request.setRequestURI("/api/v1/auth/login");
            request.setMethod("POST");
            request.addHeader("Authorization", "Bearer whatever");

            filter.doFilter(request, response, chain);

            assertThat(chain.getRequest()).isSameAs(request);
            verify(jwtDecoder, never()).decode(any());
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        @DisplayName("share-link metadata signs in a valid bearer and still passes through")
        void shareLinkReadAuthenticatesValidBearer() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            when(jwtDecoder.decode("token"))
                    .thenReturn(fullJwt(supabaseId, "bob@example.com", false, "email"));
            User existing = newUser("bob@example.com");
            existing.setSupabaseId(supabaseId);
            existing.setAuthenticationType(AuthenticationType.WEB);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(existing));
            request.setRequestURI(SHARE_LINK + "/metadata");
            request.setMethod("GET");
            request.addHeader("Authorization", "Bearer token");

            filter.doFilter(request, response, chain);

            assertThat(chain.getRequest()).isSameAs(request);
            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(EnhancedJwtAuthenticationToken.class);
        }

        @Test
        @DisplayName("share-link read with a bad bearer stays anonymous and hides the token")
        void shareLinkReadIgnoresInvalidBearer() throws Exception {
            when(jwtDecoder.decode("bad")).thenThrow(new BadJwtException("bad"));
            request.setRequestURI(SHARE_LINK);
            request.setMethod("GET");
            request.addHeader("Authorization", "Bearer bad");

            filter.doFilter(request, response, chain);

            HttpServletRequest forwarded = (HttpServletRequest) chain.getRequest();
            assertThat(forwarded.getHeader("Authorization")).isNull();
            assertThat(Collections.list(forwarded.getHeaderNames()))
                    .noneMatch(name -> name.equalsIgnoreCase("Authorization"));
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        void shareLinkReadCannotAuthenticateACompanyMemberWithAnUnadmittedSession()
                throws Exception {
            CompanySsoPolicy policy = mock(CompanySsoPolicy.class);
            filter.withCompanySsoPolicy(policy);
            Jwt jwt = fullJwt(UUID.randomUUID(), "company@example.com", false, "email");
            User member = newUser("company@example.com");
            when(jwtDecoder.decode("token")).thenReturn(jwt);
            when(policy.resolve(jwt)).thenReturn(Optional.of(member));
            doThrow(new CompanySsoException("COMPANY_SSO_REQUIRED", "Sign in"))
                    .when(policy)
                    .assertAccess(member, jwt);
            request.setRequestURI(SHARE_LINK);
            request.setMethod("GET");
            request.addHeader("Authorization", "Bearer token");

            filter.doFilter(request, response, chain);

            HttpServletRequest forwarded = (HttpServletRequest) chain.getRequest();
            assertThat(forwarded.getHeader("Authorization")).isNull();
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThat(response.getStatus()).isEqualTo(200);
        }

        @Test
        @DisplayName("already-authenticated context passes through without decoding")
        void alreadyAuthenticatedPassesThrough() throws Exception {
            SecurityContextHolder.getContext()
                    .setAuthentication(
                            new UsernamePasswordAuthenticationToken("someone", null, List.of()));
            request.setRequestURI("/api/v1/something");
            request.setMethod("POST");
            request.addHeader("Authorization", "Bearer whatever");

            filter.doFilter(request, response, chain);

            assertThat(chain.getRequest()).isSameAs(request);
            verify(jwtDecoder, never()).decode(any());
        }

        @Test
        @DisplayName("null Authorization header with no api key passes through")
        void nullAuthHeaderPassesThrough() throws Exception {
            request.setRequestURI("/api/v1/something");
            request.setMethod("POST");

            filter.doFilter(request, response, chain);

            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            verify(jwtDecoder, never()).decode(any());
        }

        @Test
        @DisplayName("non-Bearer Authorization header is ignored by JWT path")
        void nonBearerHeaderIgnored() throws Exception {
            request.setRequestURI("/api/v1/something");
            request.setMethod("POST");
            request.addHeader("Authorization", "Basic dXNlcjpwYXNz");

            filter.doFilter(request, response, chain);

            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            verify(jwtDecoder, never()).decode(any());
        }
    }

    @Nested
    @DisplayName("shouldNotFilter")
    class ShouldNotFilter {

        @Test
        @DisplayName("GET static resource is skipped")
        void getStaticResourceSkipped() {
            request.setMethod("GET");
            request.setRequestURI("/css/app.css");
            assertThat(filter.shouldNotFilter(request)).isTrue();
        }

        @Test
        @DisplayName("GET frontend route is skipped")
        void getFrontendRouteSkipped() {
            request.setMethod("GET");
            request.setRequestURI("/dashboard");
            assertThat(filter.shouldNotFilter(request)).isTrue();
        }

        @Test
        @DisplayName("public auth endpoint is skipped regardless of method")
        void publicAuthEndpointSkipped() {
            request.setMethod("POST");
            request.setRequestURI("/api/v1/auth/login");
            assertThat(filter.shouldNotFilter(request)).isTrue();
        }

        @Test
        @DisplayName("share-link download and metadata are filtered so a bearer can sign in")
        void shareLinkReadsFiltered() {
            request.setMethod("GET");
            request.setRequestURI(SHARE_LINK + "/metadata");
            assertThat(filter.shouldNotFilter(request)).isFalse();
            request.setRequestURI(SHARE_LINK);
            assertThat(filter.shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("POST to a protected api endpoint is filtered")
        void postProtectedEndpointFiltered() {
            request.setMethod("POST");
            request.setRequestURI("/api/v1/something");
            assertThat(filter.shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("GET percent-encoded api path is filtered")
        void getEncodedApiPathFiltered() {
            request.setMethod("GET");
            request.setRequestURI("/%61pi/v1/info/load/all");
            assertThat(filter.shouldNotFilter(request)).isFalse();
        }

        @Test
        @DisplayName("GET percent-encoded actuator path is filtered")
        void getEncodedActuatorPathFiltered() {
            request.setMethod("GET");
            request.setRequestURI("/%61ctuator/prometheus");
            assertThat(filter.shouldNotFilter(request)).isFalse();
        }
    }

    @Nested
    @DisplayName("apiKeyAuthenticated already-authenticated branch")
    class ApiKeyShortCircuit {

        @Test
        @DisplayName("a valid API key is independent of the browser sign-in policy")
        void apiKeyValidStillAuthenticates() throws Exception {
            var policy = mock(CompanySsoPolicy.class);
            filter.withCompanySsoPolicy(policy);
            User user = newUser("alice");
            when(apiKeyAuthenticationService.authenticate("k1"))
                    .thenReturn(
                            Optional.of(
                                    new stirling.software.proprietary.security.service
                                            .ApiKeyAuthenticationService.ApiKeyAuthentication(
                                            user, null, user.getAuthorities())));

            request.setRequestURI("/api/v1/something");
            request.setMethod("POST");
            request.addHeader("X-API-KEY", "k1");

            filter.doFilter(request, response, chain);

            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNotNull();
            verifyNoInteractions(policy);
            verify(userService).trackApiKeyFirstUse(user);
            verify(jwtDecoder, never()).decode(any());
        }
    }

    @Nested
    @DisplayName("anonymous user flows")
    class AnonymousFlows {

        @Test
        @DisplayName("new anonymous user is created with the anon_ email and LIMITED_API_USER role")
        void newAnonymousUserCreated() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, null, true, null);
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, null, true));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            when(saasTeamService.provisionUser(any(User.class), eq(false)))
                    .thenAnswer(
                            inv -> {
                                User u = inv.getArgument(0);
                                assertThat(u.getUsername())
                                        .startsWith(SupabaseAuthenticationFilter.ANON_PREFIX);
                                assertThat(u.getAuthenticationType())
                                        .isEqualToIgnoringCase(AuthenticationType.ANONYMOUS.name());
                                return u;
                            });

            bearer("tok");
            filter.doFilter(request, response, chain);

            verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(false));
            // Guests get NO team; a home team + grant is provisioned only on signup/upgrade.
            verify(saasTeamService, never()).ensurePersonalTeam(any());
            // Anonymous mirror row created with null email and anon flag true.
            verify(supabaseUserService).createSupabaseUser(supabaseId, null, true);
            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(EnhancedJwtAuthenticationToken.class);
            // Anonymous sessions keep the raw Jwt principal, not a User.
            assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                    .isSameAs(jwt);
        }

        @Test
        @DisplayName("anonymous local user is upgraded once the Supabase row is non-anonymous")
        void anonymousUserUpgradedToWeb() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            // amr password -> WEB upgrade type.
            Jwt jwt = withAmr(fullJwt(supabaseId, "real@example.com", false, "email"), "password");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "real@example.com", false));

            User local = newUser("anon_old");
            local.setSupabaseId(supabaseId);
            local.setAuthenticationType(AuthenticationType.ANONYMOUS);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));
            when(saasTeamService.saveUserWithPersonalTeam(any(User.class)))
                    .thenAnswer(inv -> inv.getArgument(0));

            bearer("tok");
            filter.doFilter(request, response, chain);

            verify(saasTeamService).saveUserWithPersonalTeam(any(User.class));
            assertThat(local.getEmail()).isEqualTo("real@example.com");
            assertThat(local.getUsername()).isEqualTo("real@example.com");
            assertThat(local.getAuthenticationType())
                    .isEqualToIgnoringCase(AuthenticationType.WEB.name());
        }

        @Test
        @DisplayName("oauth amr upgrades anonymous user to OAUTH2")
        void anonymousUpgradeOauthAmr() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = withAmr(fullJwt(supabaseId, "oauth@example.com", false, "google"), "oauth");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "oauth@example.com", false));

            User local = newUser("anon_old");
            local.setSupabaseId(supabaseId);
            local.setAuthenticationType(AuthenticationType.ANONYMOUS);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));
            when(saasTeamService.saveUserWithPersonalTeam(any(User.class)))
                    .thenAnswer(inv -> inv.getArgument(0));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(local.getAuthenticationType())
                    .isEqualToIgnoringCase(AuthenticationType.OAUTH2.name());
        }

        @Test
        @DisplayName("email collision while upgrading anonymous user yields 401")
        void anonymousUpgradeEmailCollision() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "dupe@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "dupe@example.com", false));

            User local = newUser("anon_old");
            local.setSupabaseId(supabaseId);
            local.setAuthenticationType(AuthenticationType.ANONYMOUS);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));
            when(saasTeamService.saveUserWithPersonalTeam(any(User.class)))
                    .thenThrow(new DataIntegrityViolationException("email exists"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        private Jwt withAmr(Jwt base, String method) {
            Map<String, Object> claims = new HashMap<>(base.getClaims());
            claims.put("amr", List.of(Map.of("method", method, "timestamp", 1L)));
            return new Jwt(
                    base.getTokenValue(),
                    base.getIssuedAt(),
                    base.getExpiresAt(),
                    base.getHeaders(),
                    claims);
        }
    }

    @Nested
    @DisplayName("disabled accounts")
    class DisabledAccounts {

        private void signIn(Boolean enabled) {
            UUID supabaseId = UUID.randomUUID();
            when(jwtDecoder.decode("tok"))
                    .thenReturn(fullJwt(supabaseId, "bob@example.com", false, "email"));
            User user = newUser("bob@example.com");
            user.setAuthenticationType(AuthenticationType.WEB);
            user.setEnabled(enabled);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(user));
        }

        @Test
        void areRefused() throws Exception {
            signIn(false);
            bearer("tok");

            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(chain.getRequest()).isNull();
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        void openAShareLinkLikeAnyoneElse() throws Exception {
            signIn(false);
            request.setRequestURI(SHARE_LINK);
            request.setMethod("GET");
            request.addHeader("Authorization", "Bearer tok");

            filter.doFilter(request, response, chain);

            assertThat(((HttpServletRequest) chain.getRequest()).getHeader("Authorization"))
                    .isNull();
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        @DisplayName("an account whose flag was never set can sign in")
        void neverSetMeansEnabled() throws Exception {
            signIn(null);
            bearer("tok");

            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(EnhancedJwtAuthenticationToken.class);
        }
    }

    @Nested
    @DisplayName("getOrCreateUser error paths")
    class GetOrCreateErrors {

        @Test
        @DisplayName("UserNotFoundException from the mirror lookup yields 401")
        void userNotFoundYields401() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "ghost@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenThrow(new UserNotFoundException("missing"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        @DisplayName("unexpected runtime error is wrapped as an auth failure (401)")
        void unexpectedErrorYields401() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "boom@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenThrow(new IllegalStateException("db down"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }

        @Test
        @DisplayName("non-UUID subject propagates IllegalArgumentException from UUID.fromString")
        void nonUuidSubjectThrows() throws Exception {
            Map<String, Object> claims = new HashMap<>();
            claims.put("iss", "https://example.supabase.co/auth/v1");
            claims.put("sub", "not-a-uuid");
            claims.put("aud", List.of("authenticated"));
            claims.put("exp", Instant.now().plusSeconds(3600).getEpochSecond());
            claims.put("iat", Instant.now().getEpochSecond());
            claims.put("role", "authenticated");
            claims.put("aal", "aal1");
            claims.put("session_id", "sess");
            claims.put("is_anonymous", false);
            claims.put("email", "x@example.com");
            claims.put("app_metadata", Map.of("provider", "email"));
            Jwt jwt =
                    new Jwt(
                            "tok",
                            Instant.now(),
                            Instant.now().plusSeconds(3600),
                            Map.of("alg", "HS256"),
                            claims);
            when(jwtDecoder.decode("tok")).thenReturn(jwt);

            bearer("tok");
            // UUID.fromString on a malformed subject is not caught by the JwtException handler.
            assertThatThrownBy(() -> filter.doFilter(request, response, chain))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("Invalid UUID string");
        }
    }

    @Nested
    @DisplayName("createUser validation and race handling")
    class CreateUserPaths {

        @Test
        @DisplayName("missing provider for a non-anonymous user yields 401")
        void missingProviderYields401() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            // provider null -> no app_metadata claim at all.
            Jwt jwt = fullJwt(supabaseId, "noprov@example.com", false, null);
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "noprov@example.com", false));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            verify(saasTeamService, never()).provisionUser(any(), anyBoolean());
        }

        @Test
        @DisplayName("createSupabaseUser DataIntegrityViolation is swallowed; user still created")
        void createSupabaseUserConflictIgnored() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "race@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "race@example.com", false));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            org.mockito.Mockito.doThrow(new DataIntegrityViolationException("dup"))
                    .when(supabaseUserService)
                    .createSupabaseUser(eq(supabaseId), any(), eq(false));
            when(saasTeamService.provisionUser(any(User.class), eq(true)))
                    .thenAnswer(inv -> inv.getArgument(0));

            bearer("tok");
            filter.doFilter(request, response, chain);

            verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(true));
            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(EnhancedJwtAuthenticationToken.class);
        }

        @Test
        @DisplayName("createSupabaseUser unexpected error yields 401")
        void createSupabaseUserUnexpectedErrorYields401() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "fail@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "fail@example.com", false));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            org.mockito.Mockito.doThrow(new IllegalStateException("mirror down"))
                    .when(supabaseUserService)
                    .createSupabaseUser(eq(supabaseId), any(), eq(false));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
            verify(saasTeamService, never()).provisionUser(any(), anyBoolean());
        }

        @Test
        @DisplayName("unique conflict on provisioning adopts the account's existing row")
        void provisionConflictAdoptsExistingRow() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "winner@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "winner@example.com", false));

            User winner = newUser("winner@example.com");
            winner.setSupabaseId(supabaseId);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            when(userService.findBySupabaseId(supabaseId)).thenReturn(Optional.of(winner));
            when(saasTeamService.provisionUser(any(User.class), eq(true)))
                    .thenThrow(new DataIntegrityViolationException("dup user"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            // The existing row was committed with its team, so it is adopted as-is.
            verify(saasTeamService, never()).ensurePersonalTeam(any());
            assertThat(SecurityContextHolder.getContext().getAuthentication())
                    .isInstanceOf(EnhancedJwtAuthenticationToken.class);
        }

        @Test
        @DisplayName("unique conflict with no row for the account yields 401")
        void provisionConflictWithoutRowYields401() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "lost@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "lost@example.com", false));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            when(saasTeamService.provisionUser(any(User.class), eq(true)))
                    .thenThrow(new DataIntegrityViolationException("dup user"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            assertThat(response.getStatus()).isEqualTo(401);
        }

        @Test
        @DisplayName("personal team creation failure fails the request, it is not swallowed")
        void personalTeamFailureFailsAuth() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            Jwt jwt = fullJwt(supabaseId, "team@example.com", false, "email");
            when(jwtDecoder.decode("tok")).thenReturn(jwt);
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, "team@example.com", false));
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
            when(saasTeamService.provisionUser(any(User.class), eq(true)))
                    .thenThrow(new IllegalStateException("team boom"));

            bearer("tok");
            filter.doFilter(request, response, chain);

            // A teamless account has no portal access, so a failed provision must surface
            // rather than admit a half-built user.
            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        }
    }

    @Nested
    @DisplayName("Existing accounts are never re-provisioned on the request path")
    class ExistingAccountProvisioning {

        private User existingWebUser(UUID supabaseId) {
            User local = newUser("real@example.com");
            local.setSupabaseId(supabaseId);
            local.setAuthenticationType(AuthenticationType.WEB);
            return local;
        }

        @Test
        @DisplayName("a teamless account is left alone, not healed on every request")
        void teamlessAccountIsNotHealed() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            when(jwtDecoder.decode("tok"))
                    .thenReturn(fullJwt(supabaseId, "real@example.com", false, "email"));

            User local = existingWebUser(supabaseId);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));

            bearer("tok");
            filter.doFilter(request, response, chain);

            // Healing here would run per request with no mutual exclusion, so parallel
            // requests would mint duplicate teams. Provisioning belongs to signup alone.
            verify(saasTeamService, never()).ensurePersonalTeam(any(User.class));
            verify(saasTeamService, never()).saveUserWithPersonalTeam(any(User.class));
            verify(saasTeamService, never()).provisionUser(any(), anyBoolean());
            verify(supabaseUserService, never()).getUser(any());
            assertThat(local.getTeam()).isNull();
        }

        @Test
        @DisplayName("an account that already has a team is left alone")
        void noOpWhenTeamPresent() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            when(jwtDecoder.decode("tok"))
                    .thenReturn(fullJwt(supabaseId, "real@example.com", false, "email"));

            User local = existingWebUser(supabaseId);
            Team existing = new Team();
            local.setTeam(existing);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));

            bearer("tok");
            filter.doFilter(request, response, chain);

            verify(saasTeamService, never()).ensurePersonalTeam(any(User.class));
            verify(supabaseUserService, never()).getUser(any());
            assertThat(local.getTeam()).isSameAs(existing);
        }

        @Test
        @DisplayName("a guest session is never given a team")
        void guestStaysTeamless() throws Exception {
            UUID supabaseId = UUID.randomUUID();
            when(jwtDecoder.decode("tok")).thenReturn(fullJwt(supabaseId, null, true, "email"));
            when(supabaseUserService.getUser(supabaseId))
                    .thenReturn(supabaseUser(supabaseId, null, true));

            User local = newUser("anon_guest");
            local.setSupabaseId(supabaseId);
            local.setAuthenticationType(AuthenticationType.ANONYMOUS);
            when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(local));

            bearer("tok");
            filter.doFilter(request, response, chain);

            verify(saasTeamService, never()).ensurePersonalTeam(any(User.class));
            assertThat(local.getTeam()).isNull();
        }
    }
}
