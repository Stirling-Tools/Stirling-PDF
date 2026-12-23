package stirling.software.proprietary.mcp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.UserService;

/** Which Stirling account an MCP token is bound to. */
class McpUserBindingFilterTest {

    private final UserService users = mock(UserService.class);

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void supabaseSubjectWins_soAChangedEmailStillReachesItsOwnAccount() throws Exception {
        UUID id = UUID.randomUUID();
        when(users.findBySupabaseId(id)).thenReturn(Optional.of(user("old@example.com")));
        when(users.findByUsernameIgnoreCase(any())).thenReturn(Optional.empty());

        Authentication bound = run(token(id.toString(), "new@example.com"));

        assertEquals("old@example.com", bound.getName());
    }

    @Test
    void nonUuidSubjectsFallBackToTheUsernameClaim() throws Exception {
        when(users.findByUsernameIgnoreCase("alice@example.com"))
                .thenReturn(Optional.of(user("alice@example.com")));

        Authentication bound = run(token("keycloak-subject", "alice@example.com"));

        assertEquals("alice@example.com", bound.getName());
    }

    @Test
    void noMatchingAccountIsRefused() throws Exception {
        when(users.findByUsernameIgnoreCase(any())).thenReturn(Optional.empty());
        SecurityContextHolder.getContext().setAuthentication(token("x", "nobody@example.com"));
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter(true, true).doFilter(new MockHttpServletRequest(), response, chain);

        assertEquals(403, response.getStatus());
        assertNull(chain.getRequest());
    }

    @Test
    void anEmailNowUsedBySomeoneElseDoesNotReachTheOldAccount() throws Exception {
        User previousOwner = user("old@example.com");
        previousOwner.setSupabaseId(UUID.randomUUID());
        when(users.findBySupabaseId(any())).thenReturn(Optional.empty());
        when(users.findByUsernameIgnoreCase("old@example.com"))
                .thenReturn(Optional.of(previousOwner));

        assertEquals(403, status(token(UUID.randomUUID().toString(), "old@example.com")));
    }

    @Test
    void withoutTheAccountCheckAClaimNeverBecomesARealAccount() throws Exception {
        when(users.findByUsernameIgnoreCase("admin")).thenReturn(Optional.of(user("admin")));
        SecurityContextHolder.getContext().setAuthentication(token("x", "admin"));

        filter(false, true)
                .doFilter(
                        new MockHttpServletRequest(),
                        new MockHttpServletResponse(),
                        new MockFilterChain());

        assertEquals(
                LocalMcpAuthenticationPolicy.UNBOUND_PREFIX + "admin",
                SecurityContextHolder.getContext().getAuthentication().getName());
    }

    @Test
    void withNameMatchingOffOnlyTheLinkedAccountBinds() throws Exception {
        when(users.findBySupabaseId(any())).thenReturn(Optional.empty());
        when(users.findByUsernameIgnoreCase("legacy@example.com"))
                .thenReturn(Optional.of(user("legacy@example.com")));
        SecurityContextHolder.getContext()
                .setAuthentication(token(UUID.randomUUID().toString(), "legacy@example.com"));
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter(true, false).doFilter(new MockHttpServletRequest(), response, new MockFilterChain());

        assertEquals(403, response.getStatus());
    }

    @Test
    void guestSessionsAreToldToSignIn() throws Exception {
        Jwt jwt =
                Jwt.withTokenValue("t")
                        .header("alg", "RS256")
                        .subject(UUID.randomUUID().toString())
                        .claim("is_anonymous", true)
                        .build();
        SecurityContextHolder.getContext()
                .setAuthentication(new JwtAuthenticationToken(jwt, List.of()));
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter(true, true).doFilter(new MockHttpServletRequest(), response, new MockFilterChain());

        assertEquals(403, response.getStatus());
        assertTrue(response.getContentAsString().contains("Guest sessions"));
    }

    private McpUserBindingFilter filter(
            boolean requireExistingAccount, boolean matchUnlinkedByUsername) {
        var settings = new ApplicationProperties.Mcp.Auth();
        settings.setUsernameClaim("email");
        settings.setRequireExistingAccount(requireExistingAccount);
        settings.setMatchUnlinkedByUsername(matchUnlinkedByUsername);
        return new McpUserBindingFilter(new LocalMcpAuthenticationPolicy(users, settings));
    }

    @Test
    void builtinUsesTheSubjectEvenWhenAnotherUsernameClaimIsConfigured() throws Exception {
        var settings = new ApplicationProperties.Mcp.Auth();
        settings.setMode("builtin");
        settings.setUsernameClaim("email");
        settings.setRequireExistingAccount(false);
        when(users.findByUsernameIgnoreCase("alice")).thenReturn(Optional.of(user("alice")));
        SecurityContextHolder.getContext().setAuthentication(token("alice", "other@example.com"));

        new McpUserBindingFilter(new LocalMcpAuthenticationPolicy(users, settings))
                .doFilter(
                        new MockHttpServletRequest(),
                        new MockHttpServletResponse(),
                        new MockFilterChain());

        assertEquals("alice", SecurityContextHolder.getContext().getAuthentication().getName());
        verify(users, never()).findByUsernameIgnoreCase("other@example.com");
    }

    @Test
    void builtinAlwaysRequiresAnExistingAccountAndNeverAutoProvisions() throws Exception {
        var settings = new ApplicationProperties.Mcp.Auth();
        settings.setMode("builtin");
        settings.setRequireExistingAccount(false);
        settings.setAutoProvisionUsers(true);
        SecurityContextHolder.getContext()
                .setAuthentication(token("missing", "missing@example.com"));
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        new McpUserBindingFilter(new LocalMcpAuthenticationPolicy(users, settings))
                .doFilter(new MockHttpServletRequest(), response, chain);

        assertEquals(403, response.getStatus());
        assertNull(chain.getRequest());
        verify(users, never()).saveUserCore(any());
    }

    private int status(JwtAuthenticationToken token) throws Exception {
        SecurityContextHolder.getContext().setAuthentication(token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter(true, true).doFilter(new MockHttpServletRequest(), response, new MockFilterChain());
        return response.getStatus();
    }

    private Authentication run(JwtAuthenticationToken token) throws Exception {
        SecurityContextHolder.getContext().setAuthentication(token);
        filter(true, true)
                .doFilter(
                        new MockHttpServletRequest(),
                        new MockHttpServletResponse(),
                        new MockFilterChain());
        return SecurityContextHolder.getContext().getAuthentication();
    }

    private static JwtAuthenticationToken token(String subject, String email) {
        Jwt jwt =
                Jwt.withTokenValue("t")
                        .header("alg", "RS256")
                        .subject(subject)
                        .claim("email", email)
                        .build();
        return new JwtAuthenticationToken(jwt, List.of());
    }

    private static User user(String username) {
        User user = new User();
        user.setUsername(username);
        user.setEnabled(true);
        return user;
    }
}
