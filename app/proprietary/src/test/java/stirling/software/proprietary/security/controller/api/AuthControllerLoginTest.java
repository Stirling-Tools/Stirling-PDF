package stirling.software.proprietary.security.controller.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.Role;
import stirling.software.proprietary.access.service.ResourceAccessService;
import stirling.software.proprietary.access.service.TeamLeadLookup;
import stirling.software.proprietary.audit.AuditContext;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.LoginLandingView;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.model.api.user.UsernameAndPassMfa;
import stirling.software.proprietary.security.service.CustomUserDetailsService;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.LoginLandingService;
import stirling.software.proprietary.security.service.MfaService;
import stirling.software.proprietary.security.service.RefreshRateLimitService;
import stirling.software.proprietary.security.service.TotpService;
import stirling.software.proprietary.security.service.UserService;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

@ExtendWith(MockitoExtension.class)
class AuthControllerLoginTest {

    private final ObjectMapper objectMapper = JsonMapper.builder().build();

    private MockMvc mockMvc;
    private ApplicationProperties.Security securityProperties;

    @Mock private UserService userService;
    @Mock private JwtServiceInterface jwtService;
    @Mock private CustomUserDetailsService userDetailsService;
    @Mock private LoginAttemptService loginAttemptService;
    @Mock private MfaService mfaService;
    @Mock private TotpService totpService;
    @Mock private RefreshRateLimitService refreshRateLimitService;
    @Mock private ResourceAccessService resourceAccessService;
    @Mock private TeamLeadLookup teamLeadLookup;
    @Mock private LoginLandingService loginLandingService;

    @BeforeEach
    void setUp() {
        securityProperties = new ApplicationProperties.Security();
        securityProperties.setLoginMethod("all");
        securityProperties.getJwt().setTokenExpiryMinutes(60);
        securityProperties.getJwt().setRefreshGraceMinutes(5);

        ApplicationProperties applicationProperties = new ApplicationProperties();
        applicationProperties.setSecurity(securityProperties);

        AuthController controller =
                new AuthController(
                        userService,
                        jwtService,
                        userDetailsService,
                        loginAttemptService,
                        mfaService,
                        totpService,
                        refreshRateLimitService,
                        securityProperties,
                        applicationProperties,
                        new stirling.software.proprietary.service.AiUserDataService(null),
                        resourceAccessService,
                        teamLeadLookup,
                        org.mockito.Mockito.mock(
                                stirling.software.proprietary.service.OrgOwnerService.class),
                        loginLandingService);
        lenient()
                .when(loginLandingService.getLandingView(any()))
                .thenReturn(LoginLandingView.EDITOR);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void loginRejectsWhenUserPassDisabled() throws Exception {
        securityProperties.setLoginMethod(
                ApplicationProperties.Security.LoginMethods.OAUTH2.toString());
        UsernameAndPassMfa payload = buildPayload(null);

        mockMvc.perform(
                        post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isForbidden())
                .andExpect(
                        jsonPath("$.error")
                                .value(
                                        "Username/password authentication is not enabled. Please use the configured authentication method."));

        verify(userDetailsService, never()).loadUserByUsername(any());
    }

    @Test
    void loginBlockedAccountReturnsUnauthorized() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        when(loginAttemptService.isBlocked("user@example.com")).thenReturn(true);

        mockMvc.perform(
                        post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isUnauthorized())
                .andExpect(
                        jsonPath("$.error")
                                .value("Account is locked due to too many failed attempts"));

        verify(loginAttemptService, never()).loginSucceeded(any());
    }

    @Test
    void loginRequiresMfaCodeWhenEnabled() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        User user = buildUser();
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(userService.isPasswordCorrect(user, "pw")).thenReturn(true);
        when(mfaService.isMfaEnabled(user)).thenReturn(true);

        MvcResult result =
                mockMvc.perform(
                                post("/api/v1/auth/login")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(payload)))
                        .andExpect(status().isUnauthorized())
                        .andExpect(jsonPath("$.error").value("mfa_required"))
                        .andReturn();

        verify(loginAttemptService, never()).loginSucceeded(any());
        assertThat(AuditContext.secondFactorRequired(result.getRequest())).isTrue();
        assertThat(AuditContext.subject(result.getRequest())).isNull();
    }

    @Test
    void loginFailsWhenPasswordIncorrect() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        User user = buildUser();
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(userService.isPasswordCorrect(user, "pw")).thenReturn(false);

        mockMvc.perform(
                        post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("Invalid username or password"))
                .andExpect(
                        request().attribute(AuditContext.REQ_ATTR_PRINCIPAL, "user@example.com"));

        verify(loginAttemptService).loginFailed("user@example.com");
    }

    @Test
    void malformedUsernameIsNotNamedOnTheAuditEvent() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        payload.setUsername("=HYPERLINK(\"http://x\")");
        when(userDetailsService.loadUserByUsername(any()))
                .thenThrow(new UsernameNotFoundException("missing"));

        mockMvc.perform(
                        post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isUnauthorized())
                .andExpect(request().attribute(AuditContext.REQ_ATTR_PRINCIPAL, (Object) null));
    }

    @Test
    void loginSucceedsAndGeneratesToken() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        User user = buildUser();
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(userService.isPasswordCorrect(user, "pw")).thenReturn(true);
        when(mfaService.isMfaEnabled(user)).thenReturn(false);
        when(jwtService.generateToken(eq("user@example.com"), any(Map.class)))
                .thenReturn("token-123");

        mockMvc.perform(
                        post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.access_token").value("token-123"))
                .andExpect(jsonPath("$.user.username").value("user@example.com"))
                .andExpect(jsonPath("$.user.loginLandingView").value("editor"));

        verify(loginAttemptService).loginSucceeded("user@example.com");
    }

    @Test
    void failedLoginDoesNotClaimTheAttemptedUserAsTheAuditActor() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        User user = buildUser();
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(userService.isPasswordCorrect(user, "pw")).thenReturn(false);

        MvcResult result =
                mockMvc.perform(
                                post("/api/v1/auth/login")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(payload)))
                        .andExpect(status().isUnauthorized())
                        .andReturn();

        assertThat(AuditContext.subject(result.getRequest())).isNull();
        assertThat(AuditContext.attemptedSubject(result.getRequest()))
                .isEqualTo("user@example.com");
        assertThat(AuditContext.secondFactorRequired(result.getRequest())).isFalse();
    }

    @Test
    void emptyPasswordStillRecordsAttemptedUsername() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        payload.setPassword("");
        MvcResult result =
                mockMvc.perform(
                                post("/api/v1/auth/login")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(payload)))
                        .andExpect(status().isBadRequest())
                        .andReturn();
        assertThat(AuditContext.attemptedSubject(result.getRequest()))
                .isEqualTo("user@example.com");
        assertThat(AuditContext.subject(result.getRequest())).isNull();
        verify(userDetailsService, never()).loadUserByUsername(any());
    }

    @Test
    void successfulLoginRecordsTheAuditActor() throws Exception {
        UsernameAndPassMfa payload = buildPayload(null);
        User user = buildUser();
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(userService.isPasswordCorrect(user, "pw")).thenReturn(true);
        when(mfaService.isMfaEnabled(user)).thenReturn(false);
        when(jwtService.generateToken(eq("user@example.com"), any(Map.class)))
                .thenReturn("token-123");

        MvcResult result =
                mockMvc.perform(
                                post("/api/v1/auth/login")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(payload)))
                        .andExpect(status().isOk())
                        .andReturn();

        assertThat(AuditContext.subject(result.getRequest())).isEqualTo("user@example.com");
    }

    @Test
    void refreshReturnsUnauthorizedWhenTokenMissing() throws Exception {
        when(jwtService.extractToken(any())).thenReturn(null);
        mockMvc.perform(post("/api/v1/auth/refresh"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("No token found"));
    }

    @Test
    void refreshReturnsNewTokenWhenValid() throws Exception {
        User user = buildUser();
        when(jwtService.extractToken(any())).thenReturn("old");
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", "user@example.com");
        claims.put("exp", new Date(System.currentTimeMillis() + 60_000));
        when(jwtService.extractClaimsAllowExpired("old")).thenReturn(claims);
        // Rate limiting is not checked for valid tokens, so no stub needed
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(jwtService.generateToken(eq("user@example.com"), any(Map.class)))
                .thenReturn("new-token");

        mockMvc.perform(post("/api/v1/auth/refresh"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user").exists())
                .andExpect(jsonPath("$.session.access_token").value("new-token"))
                .andExpect(
                        jsonPath("$.session.expires_in")
                                .value(3600)); // 60 minutes * 60 = 3600 seconds

        // clearRefreshAttempts is intentionally not called - tokens expire naturally after grace
        // period
    }

    @Test
    void refreshRejectsTokenExpiredBeyondGrace() throws Exception {
        when(jwtService.extractToken(any())).thenReturn("old");
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", "user@example.com");
        claims.put(
                "exp",
                new Date(
                        System.currentTimeMillis()
                                - (10 * 60_000))); // 10 minutes ago, beyond 5 minute grace
        when(jwtService.extractClaimsAllowExpired("old")).thenReturn(claims);

        mockMvc.perform(post("/api/v1/auth/refresh"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("Token refresh failed"));

        verify(userDetailsService, never()).loadUserByUsername(any());
        verify(refreshRateLimitService, never()).isRefreshAllowed(any(), any(Long.class));
    }

    @Test
    void refreshAcceptsTokenExpiredWithinGrace() throws Exception {
        User user = buildUser();
        when(jwtService.extractToken(any())).thenReturn("old");
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", "user@example.com");
        claims.put(
                "exp",
                new Date(
                        System.currentTimeMillis()
                                - 60_000)); // 1 minute ago, within 5 minute grace
        when(jwtService.extractClaimsAllowExpired("old")).thenReturn(claims);
        when(refreshRateLimitService.isRefreshAllowed(any(), any(Long.class))).thenReturn(true);
        when(userDetailsService.loadUserByUsername("user@example.com")).thenReturn(user);
        when(jwtService.generateToken(eq("user@example.com"), any(Map.class)))
                .thenReturn("new-token");

        mockMvc.perform(post("/api/v1/auth/refresh"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.session.access_token").value("new-token"));

        // clearRefreshAttempts is intentionally not called - tokens expire naturally after grace
        // period
    }

    @Test
    void refreshRejectsWhenRateLimitExceeded() throws Exception {
        when(jwtService.extractToken(any())).thenReturn("old");
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", "user@example.com");
        claims.put("exp", new Date(System.currentTimeMillis() - 60_000)); // 1 minute ago
        when(jwtService.extractClaimsAllowExpired("old")).thenReturn(claims);
        when(refreshRateLimitService.isRefreshAllowed(any(), any(Long.class))).thenReturn(false);

        mockMvc.perform(post("/api/v1/auth/refresh"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("Too many refresh attempts"))
                .andExpect(jsonPath("$.max_attempts").exists());

        verify(userDetailsService, never()).loadUserByUsername(any());
        verify(refreshRateLimitService, never()).clearRefreshAttempts(any());
    }

    @Test
    void getCurrentUserReturnsUnauthorizedWhenAnonymous() throws Exception {
        SecurityContextHolder.clearContext();

        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("Not authenticated"));
    }

    @Test
    void getCurrentUserReturnsUserDetails() throws Exception {
        User user = buildUser();
        UsernamePasswordAuthenticationToken authentication =
                new UsernamePasswordAuthenticationToken(user, null, user.getAuthorities());
        SecurityContextHolder.getContext().setAuthentication(authentication);

        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value("user@example.com"))
                .andExpect(
                        jsonPath("$.user.authenticationType")
                                .value(AuthenticationType.WEB.name().toLowerCase()));

        SecurityContextHolder.clearContext();
    }

    @Test
    void getCurrentUserCarriesTheProcessorOptIn() throws Exception {
        User user = buildUser();
        when(loginLandingService.getLandingView(any())).thenReturn(LoginLandingView.PROCESSOR);
        SecurityContextHolder.getContext()
                .setAuthentication(
                        new UsernamePasswordAuthenticationToken(user, null, user.getAuthorities()));

        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.user.loginLandingView").value("processor"));

        SecurityContextHolder.clearContext();
    }

    private User buildUser() {
        User user = new User();
        user.setUsername("user@example.com");
        user.setEnabled(true);
        user.setAuthenticationType(AuthenticationType.WEB);

        Authority authority = new Authority();
        authority.setAuthority(Role.USER.getRoleId());
        user.addAuthorities(Set.of(authority));
        return user;
    }

    private UsernameAndPassMfa buildPayload(String mfaCode) {
        UsernameAndPassMfa payload = new UsernameAndPassMfa();
        payload.setUsername("user@example.com");
        payload.setPassword("pw");
        payload.setMfaCode(mfaCode);
        return payload;
    }
}
