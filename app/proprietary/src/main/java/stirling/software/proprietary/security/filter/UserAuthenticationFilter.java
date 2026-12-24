package stirling.software.proprietary.security.filter;

import static stirling.software.common.util.RequestUriUtils.isPublicAuthEndpoint;

import java.io.IOException;
import java.util.List;
import java.util.Optional;

import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.session.SessionInformation;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Security.OAUTH2;
import stirling.software.common.model.ApplicationProperties.Security.SAML2;
import stirling.software.common.util.RequestUriUtils;
import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.saml2.CustomSaml2AuthenticatedPrincipal;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService.ApiKeyAuthentication;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.security.session.SessionPersistentRegistry;

@Slf4j
@Component
@Profile("!saas")
public class UserAuthenticationFilter extends OncePerRequestFilter {

    /** MDC key carrying the resolved key's label into audit events for the processor feed. */
    public static final String API_KEY_LABEL_MDC = ApiKeyAuthenticationService.AUDIT_LABEL_MDC_KEY;

    private final ApplicationProperties.Security securityProp;
    private final UserService userService;
    private final ApiKeyAuthenticationService apiKeyAuthenticationService;
    private final SessionPersistentRegistry sessionPersistentRegistry;
    private final boolean loginEnabledValue;

    public UserAuthenticationFilter(
            @Lazy ApplicationProperties.Security securityProp,
            @Lazy UserService userService,
            ApiKeyAuthenticationService apiKeyAuthenticationService,
            SessionPersistentRegistry sessionPersistentRegistry,
            @Qualifier("loginEnabled") boolean loginEnabledValue) {
        this.securityProp = securityProp;
        this.userService = userService;
        this.apiKeyAuthenticationService = apiKeyAuthenticationService;
        this.sessionPersistentRegistry = sessionPersistentRegistry;
        this.loginEnabledValue = loginEnabledValue;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {

        // Start each request clean so a pooled thread can't inherit a prior request's key label -
        // but keep a label an upstream filter (JwtAuthenticationFilter) already set for a request
        // it API-key-authenticated, otherwise per-key attribution is lost on the JWT path.
        if (!(SecurityContextHolder.getContext().getAuthentication()
                instanceof ApiKeyAuthenticationToken)) {
            MDC.remove(API_KEY_LABEL_MDC);
        }

        if (!loginEnabledValue) {
            // If login is not enabled, just pass all requests without authentication
            filterChain.doFilter(request, response);
            return;
        }
        String requestURI = request.getRequestURI();

        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();

        // Check for session expiration (unsure if needed)
        //        if (authentication != null && authentication.isAuthenticated()) {
        //            String sessionId = request.getSession().getId();
        //            SessionInformation sessionInfo =
        //                    sessionPersistentRegistry.getSessionInformation(sessionId);
        //
        //            if (sessionInfo != null && sessionInfo.isExpired()) {
        //                SecurityContextHolder.clearContext();
        //                response.sendRedirect(request.getContextPath() + "/login?expired=true");
        //                return;
        //            }
        //        }

        // Check for API key in the request headers if no authentication exists
        if (authentication == null || !authentication.isAuthenticated()) {
            String apiKey = request.getHeader("X-API-KEY");
            if (apiKey != null && !apiKey.trim().isEmpty()) {
                try {
                    // Resolves the multi-key table then the legacy key, records usage, and yields a
                    // per-key label for the processor's document-source attribution.
                    Optional<ApiKeyAuthentication> resolved =
                            apiKeyAuthenticationService.authenticate(apiKey);
                    if (resolved.isEmpty()) {
                        response.setStatus(HttpStatus.UNAUTHORIZED.value());
                        response.getWriter().write("Invalid API Key.");
                        return;
                    }
                    User user = resolved.get().user();
                    authentication =
                            new ApiKeyAuthenticationToken(
                                    user, apiKey, resolved.get().authorities());
                    SecurityContextHolder.getContext().setAuthentication(authentication);
                    if (resolved.get().auditLabel() != null) {
                        MDC.put(API_KEY_LABEL_MDC, resolved.get().auditLabel());
                    }
                } catch (AuthenticationException e) {
                    // If API key authentication fails, deny the request
                    response.setStatus(HttpStatus.UNAUTHORIZED.value());
                    response.getWriter().write("Invalid API Key.");
                    return;
                }
            }
        }

        // If we still don't have any authentication, check if it's a public endpoint. If not, deny
        // the request
        if (authentication == null || !authentication.isAuthenticated()) {
            String contextPath = request.getContextPath();

            // Allow public auth endpoints to pass through without authentication
            if (isPublicAuthEndpoint(requestURI, contextPath)) {
                filterChain.doFilter(request, response);
                return;
            }

            // For API requests, return 401 with JSON response (no redirects)
            response.setStatus(HttpStatus.UNAUTHORIZED.value());
            response.setContentType("application/json");
            response.getWriter()
                    .write(
                            """
                            {
                              "error": "Unauthorized",
                              "message": "Authentication required. Please provide valid credentials or X-API-KEY header.",
                              "status": 401
                            }
                            """);
            return;
        }

        // Check if the authenticated user is disabled and invalidate their session if so
        if (authentication != null && authentication.isAuthenticated()) {

            UserLoginType loginMethod = UserLoginType.UNKNOWN;

            boolean blockRegistration = false;

            // Extract username and determine the login method
            Object principal = authentication.getPrincipal();
            String username = null;
            if (principal instanceof UserDetails detailsUser) {
                username = detailsUser.getUsername();
                loginMethod = UserLoginType.USERDETAILS;
            } else if (principal instanceof OAuth2User oAuth2User) {
                username = oAuth2User.getName();
                loginMethod = UserLoginType.OAUTH2USER;
                OAUTH2 oAuth = securityProp.getOauth2();
                blockRegistration = oAuth != null && oAuth.getBlockRegistration();
            } else if (principal instanceof CustomSaml2AuthenticatedPrincipal saml2User) {
                username = saml2User.name();
                loginMethod = UserLoginType.SAML2USER;
                SAML2 saml2 = securityProp.getSaml2();
                blockRegistration = saml2 != null && saml2.getBlockRegistration();
            } else if (principal instanceof String stringUser) {
                username = stringUser;
                loginMethod = UserLoginType.STRINGUSER;
            }

            // Check if the user exists, is disabled, or needs session invalidation
            if (username != null) {
                log.debug("Validating user: {}", username);
                // One read for both answers: the two helpers each loaded the same row, with its
                // EAGER authorities and team, on every request.
                Optional<User> existingUser = userService.findByUsernameIgnoreCase(username);
                boolean isUserExists = existingUser.isPresent();
                boolean isUserDisabled = existingUser.map(user -> !user.isEnabled()).orElse(false);

                boolean notSsoLogin =
                        !UserLoginType.OAUTH2USER.equals(loginMethod)
                                && !UserLoginType.SAML2USER.equals(loginMethod);

                // Block user registration if not allowed by configuration
                if (blockRegistration && !isUserExists) {
                    log.warn("Blocked registration for OAuth2/SAML user: {}", username);
                    SecurityContextHolder.clearContext();
                    response.setStatus(HttpStatus.FORBIDDEN.value());
                    response.setContentType("application/json");
                    response.getWriter()
                            .write(
                                    """
                                    {
                                      "error": "Forbidden",
                                      "message": "User registration is blocked by administrator",
                                      "status": 403
                                    }
                                    """);
                    return;
                }

                // Expire sessions and logout if the user does not exist or is disabled
                if (!isUserExists || isUserDisabled) {
                    log.info(
                            "Invalidating session for disabled or non-existent user: {}", username);
                    // Only this branch reads the sessions, so the query stays off the happy path.
                    List<SessionInformation> sessionsInformations =
                            sessionPersistentRegistry.getAllSessions(principal, false);
                    for (SessionInformation sessionsInformation : sessionsInformations) {
                        sessionsInformation.expireNow();
                        sessionPersistentRegistry.expireSession(sessionsInformation.getSessionId());
                    }
                }

                // Return 401 if credentials are invalid (no redirects)
                if (!isUserExists && notSsoLogin) {
                    SecurityContextHolder.clearContext();
                    response.setStatus(HttpStatus.UNAUTHORIZED.value());
                    response.setContentType("application/json");
                    response.getWriter()
                            .write(
                                    """
                                    {
                                      "error": "Unauthorized",
                                      "message": "Invalid credentials",
                                      "status": 401
                                    }
                                    """);
                    return;
                }
                if (isUserDisabled) {
                    SecurityContextHolder.clearContext();
                    response.setStatus(HttpStatus.FORBIDDEN.value());
                    response.setContentType("application/json");
                    response.getWriter()
                            .write(
                                    """
                                    {
                                      "error": "Forbidden",
                                      "message": "User account is disabled",
                                      "status": 403
                                    }
                                    """);
                    return;
                }

                // Sign-in is a stateless JWT, so this is where a user is seen. API-key calls are
                // automation with their own per-key last-used, not a person being active.
                if (!(authentication instanceof ApiKeyAuthenticationToken)) {
                    existingUser.ifPresent(sessionPersistentRegistry::recordActivity);
                }
            }
        }

        filterChain.doFilter(request, response);
    }

    private enum UserLoginType {
        USERDETAILS("UserDetails"),
        OAUTH2USER("OAuth2User"),
        STRINGUSER("StringUser"),
        UNKNOWN("Unknown"),
        SAML2USER("Saml2User");

        private String method;

        UserLoginType(String method) {
            this.method = method;
        }

        @Override
        public String toString() {
            return method;
        }
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String contextPath = request.getContextPath();

        // Allow unauthenticated access to static resources and SPA routes (GET/HEAD only)
        if ("GET".equalsIgnoreCase(request.getMethod())
                || "HEAD".equalsIgnoreCase(request.getMethod())) {
            if (RequestUriUtils.isStaticResource(contextPath, uri)
                    || RequestUriUtils.isFrontendRoute(contextPath, uri)) {
                return true;
            }
        }

        // For API routes, only skip filter for these public endpoints. MCP OAuth endpoints are
        // listed here because the anonymous-user check above would 401 them first.
        String[] publicApiPatterns = {
            "/api/v1/info/status",
            "/api/v1/auth/login",
            "/api/v1/auth/refresh",
            "/api/v1/invite/validate",
            "/api/v1/invite/accept",
            "/api/v1/ui-data/footer-info",
            "/api/v1/mcp/oauth/register",
            "/api/v1/mcp/oauth/token",
            "/api/v1/mcp/uploads/",
            "/.well-known/oauth-authorization-server",
            "/.well-known/openid-configuration",
            "/.well-known/jwks.json"
        };

        String normalizedUri;
        try {
            normalizedUri = RequestUriUtils.normalizeUri(contextPath, uri);
        } catch (IllegalArgumentException e) {
            return false;
        }
        for (String pattern : publicApiPatterns) {
            if (normalizedUri.startsWith(pattern)) {
                return true;
            }
        }

        return false;
    }
}
