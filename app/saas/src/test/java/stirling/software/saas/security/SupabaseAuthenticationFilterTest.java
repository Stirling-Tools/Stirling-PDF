package stirling.software.saas.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;

import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.model.exception.UserNotFoundException;
import stirling.software.saas.service.SupabaseUserService;

/** Unit tests for the saas-mode JWT filter. */
@ExtendWith(MockitoExtension.class)
class SupabaseAuthenticationFilterTest {

    @Mock private TeamService teamService;
    @Mock private UserService userService;
    @Mock private SupabaseUserService supabaseUserService;
    @Mock private stirling.software.saas.service.SaasTeamService saasTeamService;
    @Mock private JwtDecoder jwtDecoder;

    @Mock
    private stirling.software.proprietary.security.service.ApiKeyAuthenticationService
            apiKeyAuthenticationService;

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

    @Test
    void staticResourcePassesThroughWithoutAuth() throws Exception {
        request.setRequestURI("/css/main.css");
        request.setMethod("GET");

        filter.doFilter(request, response, chain);

        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        assertThat(chain.getRequest()).isSameAs(request);
        verify(jwtDecoder, never()).decode(any());
    }

    @Test
    void apiKeyHeaderPopulatesSecurityContext() throws Exception {
        User user = newUser("alice");
        user.setApiKey("api-key-123");
        when(apiKeyAuthenticationService.authenticate("api-key-123"))
                .thenReturn(
                        Optional.of(
                                new stirling.software.proprietary.security.service
                                        .ApiKeyAuthenticationService.ApiKeyAuthentication(
                                        user, null, user.getAuthorities())));

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("X-API-KEY", "api-key-123");

        filter.doFilter(request, response, chain);

        SecurityContext ctx = SecurityContextHolder.getContext();
        assertThat(ctx.getAuthentication())
                .isNotNull()
                .isInstanceOf(ApiKeyAuthenticationToken.class);
        assertThat(ctx.getAuthentication().isAuthenticated()).isTrue();
        verify(userService).trackApiKeyFirstUse(user);
    }

    @Test
    void mixedCredentialsCannotInstallADifferentBearerIdentity() throws Exception {
        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("X-API-KEY", "api-key-123");
        request.addHeader("Authorization", "bEaReR token");

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(401);
        verify(apiKeyAuthenticationService, never()).authenticate(any());
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
    }

    @Test
    void invalidApiKeyTriggers401() throws Exception {
        when(apiKeyAuthenticationService.authenticate("nope")).thenReturn(Optional.empty());

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("X-API-KEY", "nope");

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
    }

    @Test
    void validJwtForExistingUserSetsAuthentication() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        Jwt jwt = jwtFor(supabaseId, "alice@example.com", false, "google");
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        User existing = newUser("alice@example.com");
        existing.setSupabaseId(supabaseId);
        existing.setAuthenticationType(AuthenticationType.OAUTH2);
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.of(existing));

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        assertThat(SecurityContextHolder.getContext().getAuthentication())
                .isInstanceOf(EnhancedJwtAuthenticationToken.class);
        EnhancedJwtAuthenticationToken auth =
                (EnhancedJwtAuthenticationToken)
                        SecurityContextHolder.getContext().getAuthentication();
        assertThat(auth.getSupabaseId()).isEqualTo(supabaseId.toString());
        assertThat(auth.getEmail()).isEqualTo("alice@example.com");
        verify(userService, never()).saveUser(any());
        // An already-linked, non-anonymous account reads nothing from auth.users.
        verify(supabaseUserService, never()).getUser(any());
    }

    @Test
    void validJwtForLinkedUserWhoseSupabaseAccountWasDeletedTriggers401() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        when(jwtDecoder.decode("token"))
                .thenReturn(jwtFor(supabaseId, "gone@example.com", false, "google"));
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
        when(supabaseUserService.getUser(supabaseId))
                .thenThrow(new UserNotFoundException("Supabase user " + supabaseId + " not found"));

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        verify(userService, never()).saveUser(any());
        verify(saasTeamService, never()).provisionUser(any(), anyBoolean());
    }

    @Test
    void validJwtForNewUserTriggersUserCreation() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        Jwt jwt = jwtFor(supabaseId, "bob@example.com", false, "google");
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        when(supabaseUserService.getUser(supabaseId))
                .thenReturn(supabaseUserMatching(supabaseId, "bob@example.com", false));
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
        when(saasTeamService.provisionUser(any(User.class), eq(true)))
                .thenAnswer(inv -> inv.getArgument(0));

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        verify(supabaseUserService).createSupabaseUser(supabaseId, "bob@example.com", false);
        // Own personal team, never the shared Default team, written with the user.
        verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(true));
        verify(teamService, never()).getOrCreateDefaultTeam();
        assertThat(SecurityContextHolder.getContext().getAuthentication())
                .isInstanceOf(EnhancedJwtAuthenticationToken.class);
    }

    @Test
    void appleProviderClassifiedAsOauth2NotWeb() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        Jwt jwt = jwtFor(supabaseId, "carol@example.com", false, "apple");
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        when(supabaseUserService.getUser(supabaseId))
                .thenReturn(supabaseUserMatching(supabaseId, "carol@example.com", false));
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
        when(saasTeamService.provisionUser(any(User.class), eq(true)))
                .thenAnswer(
                        inv -> {
                            User u = inv.getArgument(0);
                            assertThat(u.getAuthenticationType())
                                    .as("Apple sign-in must be classified as OAUTH2, not WEB")
                                    .isEqualToIgnoringCase(AuthenticationType.OAUTH2.name());
                            return u;
                        });

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(true));
    }

    @Test
    void azureProviderClassifiedAsOauth2NotWeb() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        Jwt jwt = jwtFor(supabaseId, "dave@example.com", false, "azure");
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        when(supabaseUserService.getUser(supabaseId))
                .thenReturn(supabaseUserMatching(supabaseId, "dave@example.com", false));
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
        when(saasTeamService.provisionUser(any(User.class), eq(true)))
                .thenAnswer(
                        inv -> {
                            User u = inv.getArgument(0);
                            assertThat(u.getAuthenticationType())
                                    .as("Azure sign-in must be classified as OAUTH2, not WEB")
                                    .isEqualToIgnoringCase(AuthenticationType.OAUTH2.name());
                            return u;
                        });

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(true));
    }

    @Test
    void emailProviderClassifiedAsWeb() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        Jwt jwt = jwtFor(supabaseId, "eve@example.com", false, "email");
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        when(supabaseUserService.getUser(supabaseId))
                .thenReturn(supabaseUserMatching(supabaseId, "eve@example.com", false));
        when(supabaseUserService.findLinkedUser(supabaseId)).thenReturn(Optional.empty());
        when(saasTeamService.provisionUser(any(User.class), eq(true)))
                .thenAnswer(
                        inv -> {
                            User u = inv.getArgument(0);
                            assertThat(u.getAuthenticationType())
                                    .as("password/magic-link must be classified as WEB")
                                    .isEqualToIgnoringCase(AuthenticationType.WEB.name());
                            return u;
                        });

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        verify(saasTeamService, times(1)).provisionUser(any(User.class), eq(true));
    }

    @Test
    void jwtMissingRequiredClaimsTriggers401() throws Exception {
        UUID supabaseId = UUID.randomUUID();
        // Build a JWT with no email and no required claims set; should fail validation
        Map<String, Object> headers = Map.of("alg", "HS256");
        Map<String, Object> claims = Map.of("sub", supabaseId.toString());
        Jwt jwt = new Jwt("token", Instant.now(), Instant.now().plusSeconds(60), headers, claims);
        when(jwtDecoder.decode("token")).thenReturn(jwt);

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer token");

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
    }

    @Test
    void malformedJwtTriggers401() throws Exception {
        when(jwtDecoder.decode("garbage")).thenThrow(new JwtException("not a valid token"));

        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer garbage");

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
    }

    @Test
    void noAuthHeaderAndNoApiKeyJustPassesThrough() throws Exception {
        request.setRequestURI("/api/v1/something");
        request.setMethod("POST");
        // no Authorization, no X-API-KEY

        filter.doFilter(request, response, chain);

        // The filter chain still runs (downstream auth-required check happens elsewhere).
        // The filter itself should not have set anything in the context.
        assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        assertThat(chain.getRequest()).isSameAs(request);
        verify(jwtDecoder, never()).decode(any());
    }

    @Test
    void companyCeremonyNeverProvisionsAPersonalTeam() throws Exception {
        request.setRequestURI("/api/v1/company-sso/complete");
        request.setMethod("POST");
        request.addHeader("Authorization", "Bearer company-token");
        filter.doFilter(request, response, chain);
        verify(jwtDecoder, never()).decode(any());
        org.mockito.Mockito.verifyNoInteractions(saasTeamService, userService);
        assertThat(chain.getRequest()).isSameAs(request);
    }

    @Test
    void admittedCompanyIdentityUsesTheOriginalAccountWithoutProvisioning() throws Exception {
        var policy = org.mockito.Mockito.mock(stirling.software.saas.sso.CompanySsoPolicy.class);
        filter.withCompanySsoPolicy(policy);
        Jwt jwt = jwtFor(UUID.randomUUID(), "company@example.com", false, "sso:provider");
        User original = newUser("original@example.com");
        when(jwtDecoder.decode("token")).thenReturn(jwt);
        when(policy.resolve(jwt)).thenReturn(Optional.of(original));
        request.setRequestURI("/api/v1/team/my");
        request.setMethod("GET");
        request.addHeader("Authorization", "Bearer token");
        filter.doFilter(request, response, chain);
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isSameAs(original);
        verify(policy).assertAccess(original, jwt);
        org.mockito.Mockito.verifyNoInteractions(saasTeamService, userService, supabaseUserService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Bearer", "bearer", "bEaReR"})
    void unadmittedCompanyIdentityIsRedirectedBeforeAnyUserCreation(String scheme)
            throws Exception {
        var policy = org.mockito.Mockito.mock(stirling.software.saas.sso.CompanySsoPolicy.class);
        filter.withCompanySsoPolicy(policy);
        Jwt jwt = jwtFor(UUID.randomUUID(), "company@example.com", false, "sso:provider");
        when(jwtDecoder.decode("token")).thenReturn(jwt);
        when(policy.resolve(jwt))
                .thenThrow(
                        new stirling.software.saas.sso.CompanySsoException(
                                "COMPANY_SSO_REQUIRED", "Sign in"));
        request.setRequestURI("/api/v1/team/my");
        request.setMethod("GET");
        request.addHeader("Authorization", scheme + " token");
        filter.doFilter(request, response, chain);
        assertThat(response.getStatus()).isEqualTo(403);
        assertThat(response.getContentAsString()).contains("COMPANY_SSO_REQUIRED");
        assertThat(chain.getRequest()).isNull();
        org.mockito.Mockito.verifyNoInteractions(saasTeamService, userService, supabaseUserService);
    }

    @Test
    void anOrdinaryAccountNeedsOneLookup() throws Exception {
        var policy = org.mockito.Mockito.mock(stirling.software.saas.sso.CompanySsoPolicy.class);
        filter.withCompanySsoPolicy(policy);
        UUID id = UUID.randomUUID();
        User user = signedIn(id, "POST");
        when(supabaseUserService.findLinkedUserOutsideCompanySso(id)).thenReturn(Optional.of(user));

        filter.doFilter(request, response, chain);

        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isSameAs(user);
        org.mockito.Mockito.verifyNoInteractions(policy, saasTeamService, userService);
        org.mockito.Mockito.verifyNoMoreInteractions(supabaseUserService);
    }

    @Test
    void anAccountTheShortLookupDoesNotSettleGetsEveryCheck() throws Exception {
        var policy = org.mockito.Mockito.mock(stirling.software.saas.sso.CompanySsoPolicy.class);
        filter.withCompanySsoPolicy(policy);
        UUID id = UUID.randomUUID();
        User user = signedIn(id, "GET");
        Jwt jwt = jwtDecoder.decode("token");
        when(supabaseUserService.findLinkedUserOutsideCompanySso(id)).thenReturn(Optional.empty());
        when(policy.resolve(jwt)).thenReturn(Optional.of(user));
        org.mockito.Mockito.doThrow(
                        new stirling.software.saas.sso.CompanySsoException(
                                "COMPANY_SSO_REQUIRED", "Sign in"))
                .when(policy)
                .assertAccess(user, jwt);
        SignInCache cache = org.mockito.Mockito.mock(SignInCache.class);
        when(cache.get(id)).thenReturn(Optional.empty());
        filter.withSignInCache(cache);

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(403);
        verify(cache, never()).put(any(), any());
    }

    @Test
    void aPageLoadUsesTheRememberedAccountAndAnActionDoesNot() throws Exception {
        filter.withCompanySsoPolicy(
                org.mockito.Mockito.mock(stirling.software.saas.sso.CompanySsoPolicy.class));
        SignInCache cache = org.mockito.Mockito.mock(SignInCache.class);
        filter.withSignInCache(cache);
        UUID id = UUID.randomUUID();
        User remembered = signedIn(id, "GET");
        when(cache.get(id)).thenReturn(Optional.of(remembered));

        filter.doFilter(request, response, chain);
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isSameAs(remembered);
        org.mockito.Mockito.verifyNoInteractions(supabaseUserService);

        SecurityContextHolder.clearContext();
        User fresh = newUser("alice@example.com");
        when(supabaseUserService.findLinkedUserOutsideCompanySso(id))
                .thenReturn(Optional.of(fresh));
        request.setMethod("POST");
        filter.doFilter(request, response, new MockFilterChain());
        assertThat(SecurityContextHolder.getContext().getAuthentication().getPrincipal())
                .isSameAs(fresh);
        verify(cache, times(1)).get(any());
        verify(cache, never()).put(any(), any());
    }

    private User signedIn(UUID id, String method) {
        Jwt jwt = jwtFor(id, "alice@example.com", false, "email");
        when(jwtDecoder.decode("token")).thenReturn(jwt);
        request.setRequestURI("/api/v1/team/my");
        request.setMethod(method);
        request.addHeader("Authorization", "Bearer token");
        return newUser("alice@example.com");
    }

    private User newUser(String username) {
        User u = new User();
        u.setUsername(username);
        u.setRoleName("ROLE_USER");
        u.setAuthorities(new HashSet<>());
        return u;
    }

    private SupabaseUser supabaseUserMatching(UUID id, String email, boolean anonymous) {
        SupabaseUser u = new SupabaseUser();
        u.setId(id);
        u.setEmail(email);
        u.setAnonymous(anonymous);
        return u;
    }

    private Jwt jwtFor(UUID supabaseId, String email, boolean anonymous, String provider) {
        Map<String, Object> headers = Map.of("alg", "HS256");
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
            claims.put("app_metadata", Map.of("provider", provider));
        }
        return new Jwt("token", Instant.now(), Instant.now().plusSeconds(3600), headers, claims);
    }
}
