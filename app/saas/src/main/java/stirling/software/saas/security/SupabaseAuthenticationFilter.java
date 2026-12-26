package stirling.software.saas.security;

import static org.apache.commons.lang3.StringUtils.isBlank;
import static org.apache.commons.lang3.StringUtils.isNotBlank;
import static stirling.software.common.model.enumeration.Role.LIMITED_API_USER;
import static stirling.software.common.model.enumeration.Role.USER;
import static stirling.software.common.util.RequestUriUtils.isPublicAuthEndpoint;
import static stirling.software.common.util.RequestUriUtils.isShareLinkRead;
import static stirling.software.common.util.RequestUriUtils.isStaticResource;
import static stirling.software.proprietary.security.model.AuthenticationType.ANONYMOUS;
import static stirling.software.proprietary.security.model.AuthenticationType.OAUTH2;
import static stirling.software.proprietary.security.model.AuthenticationType.WEB;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.MDC;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.util.RequestUriUtils;
import stirling.software.proprietary.security.model.ApiKeyAuthenticationToken;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.Authority;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService.ApiKeyAuthentication;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.saas.model.AmrMethod;
import stirling.software.saas.model.SupabaseUser;
import stirling.software.saas.model.exception.AuthenticationFailureException;
import stirling.software.saas.model.exception.UserNotFoundException;
import stirling.software.saas.service.SaasTeamService;
import stirling.software.saas.service.SupabaseUserService;
import stirling.software.saas.sso.CompanySsoClaims;
import stirling.software.saas.sso.CompanySsoException;
import stirling.software.saas.sso.CompanySsoPolicy;
import stirling.software.saas.util.LogRedactionUtils;

/** Stateless JWT authentication filter for the saas profile. */
@Slf4j
public class SupabaseAuthenticationFilter extends OncePerRequestFilter {

    public static final String BEARER_PREFIX = "Bearer ";
    public static final String ANON_PREFIX = "anon_";

    private final TeamService teamService;
    private final UserService userService;
    private final SupabaseUserService supabaseUserService;
    private final SaasTeamService saasTeamService;
    private final JwtDecoder jwtDecoder;
    private final ApiKeyAuthenticationService apiKeyAuthenticationService;
    private CompanySsoPolicy companySsoPolicy;
    private SignInCache signInCache;
    private final AuthenticationEntryPoint authenticationEntryPoint =
            new BearerTokenAuthenticationEntryPoint();

    public SupabaseAuthenticationFilter(
            TeamService teamService,
            UserService userService,
            SupabaseUserService supabaseUserService,
            SaasTeamService saasTeamService,
            JwtDecoder jwtDecoder,
            ApiKeyAuthenticationService apiKeyAuthenticationService) {
        this.teamService = teamService;
        this.userService = userService;
        this.supabaseUserService = supabaseUserService;
        this.saasTeamService = saasTeamService;
        this.jwtDecoder = jwtDecoder;
        this.apiKeyAuthenticationService = apiKeyAuthenticationService;
    }

    /** Only clusters have one; null keeps every request on the database. */
    public SupabaseAuthenticationFilter withSignInCache(SignInCache cache) {
        this.signInCache = cache;
        return this;
    }

    /** The SaaS security configuration installs the policy before accepting requests. */
    public SupabaseAuthenticationFilter withCompanySsoPolicy(CompanySsoPolicy policy) {
        this.companySsoPolicy = policy;
        return this;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {

        // Start clean so a pooled thread can't inherit a prior request's API-key label.
        MDC.remove(ApiKeyAuthenticationService.AUDIT_LABEL_MDC_KEY);

        if (isStaticResource(request.getContextPath(), request.getRequestURI())) {
            filterChain.doFilter(request, response);
            return;
        }

        if (isPublicAuthEndpoint(request.getRequestURI(), request.getContextPath())) {
            HttpServletRequest forwarded = request;
            if (isShareLinkRead(request.getRequestURI(), request.getContextPath())
                    && !tryJwtAuthentication(request)) {
                forwarded = new WithoutAuthorizationHeader(request);
            }
            filterChain.doFilter(forwarded, response);
            return;
        }

        Authentication existingAuth = SecurityContextHolder.getContext().getAuthentication();
        if (existingAuth != null && existingAuth.isAuthenticated()) {
            filterChain.doFilter(request, response);
            return;
        }

        try {
            if (!isBlank(request.getHeader("X-API-KEY"))
                    && hasBearer(request.getHeader("Authorization"))) {
                throw new InvalidBearerTokenException("Use either a bearer token or an API key.");
            }
            if (apiKeyAuthenticated(request)) {
                filterChain.doFilter(request, response);
                return;
            }
            processJwtAuthentication(request);
        } catch (CompanySsoException e) {
            SecurityContextHolder.clearContext();
            response.setStatus(403);
            response.setContentType("application/json");
            response.getWriter()
                    .write(
                            "{\"code\":\"COMPANY_SSO_REQUIRED\",\"connectionId\":"
                                    + (e.getConnectionId() == null
                                            ? "null"
                                            : "\"" + e.getConnectionId() + "\"")
                                    + "}");
            return;
        } catch (AuthenticationException e) {
            SecurityContextHolder.clearContext();
            authenticationEntryPoint.commence(request, response, e);
            return;
        }

        filterChain.doFilter(request, response);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String contextPath = request.getContextPath();

        if (uri.startsWith(contextPath + "/api/v1/company-sso/")) return true;

        if ("GET".equalsIgnoreCase(request.getMethod())
                || "HEAD".equalsIgnoreCase(request.getMethod())) {
            if (RequestUriUtils.isStaticResource(contextPath, uri)
                    || RequestUriUtils.isFrontendRoute(contextPath, uri)) {
                return true;
            }
        }
        return isPublicAuthEndpoint(uri, contextPath) && !isShareLinkRead(uri, contextPath);
    }

    /**
     * Signs in from an optional bearer token. False when the token was rejected: the caller must
     * then hide it, or the resource-server filter later in the chain accepts it on its own.
     */
    private boolean tryJwtAuthentication(HttpServletRequest request) {
        try {
            processJwtAuthentication(request);
            return true;
        } catch (AuthenticationException | CompanySsoException e) {
            log.debug("Optional JWT on a share link ignored: {}", e.getMessage());
            SecurityContextHolder.clearContext();
            return false;
        }
    }

    private static boolean hasBearer(String header) {
        return header != null
                && header.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length());
    }

    private void processJwtAuthentication(HttpServletRequest request)
            throws AuthenticationException {

        String authHeader = request.getHeader("Authorization");
        if (!hasBearer(authHeader)) {
            return;
        }

        String token = authHeader.substring(BEARER_PREFIX.length()).trim();

        try {
            Jwt jwt = jwtDecoder.decode(token);
            String supabaseId = jwt.getSubject();

            if (!validateRequiredClaims(jwt)) {
                throw new InvalidBearerTokenException("Invalid JWT: missing required claims");
            }

            User user = findOrdinaryUser(request, jwt).orElseGet(() -> resolveUser(jwt));

            // Full accounts carry the resolved User as principal for shared
            // instanceof-User authorization; anonymous sessions keep the raw Jwt.
            EnhancedJwtAuthenticationToken authToken =
                    new EnhancedJwtAuthenticationToken(
                            jwt,
                            user.getAuthorities(),
                            user.getUsername(),
                            supabaseId,
                            isAnonymous(jwt) ? null : user);
            SecurityContextHolder.getContext().setAuthentication(authToken);

            // Hot path: runs on every authenticated request (>10 per page on a typical SPA),
            // so keep at DEBUG to avoid log-stream spam. Redact identifiers regardless so they
            // don't leak even when an operator dials logging up. The same outcome (auth granted)
            // is observable from the request/response logs of the controller chain.
            if (log.isDebugEnabled()) {
                log.debug(
                        "User {} authenticated via JWT (principal: {})",
                        LogRedactionUtils.redactSupabaseId(supabaseId),
                        LogRedactionUtils.redactEmail(user.getUsername()));
            }
        } catch (JwtException e) {
            throw new InvalidBearerTokenException("Invalid JWT", e);
        }
    }

    /** Every check, one statement each. Settles new, upgrading and company sign-in accounts. */
    private User resolveUser(Jwt jwt) {
        if (companySsoPolicy == null) return getOrCreateUser(jwt);
        User user = companySsoPolicy.resolve(jwt).orElseGet(() -> getOrCreateUser(jwt));
        companySsoPolicy.assertAccess(user, jwt);
        return user;
    }

    /** Existing accounts outside company sign-in; page loads may use a recent copy. */
    private Optional<User> findOrdinaryUser(HttpServletRequest request, Jwt jwt) {
        if (companySsoPolicy == null || isAnonymous(jwt) || isCompanySignIn(jwt)) {
            return Optional.empty();
        }
        UUID supabaseId;
        try {
            supabaseId = UUID.fromString(jwt.getSubject());
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
        boolean cacheable = signInCache != null && "GET".equals(request.getMethod());
        if (cacheable) {
            Optional<User> recent = signInCache.get(supabaseId);
            if (recent.isPresent()) return recent;
        }
        Instant readAt = Instant.now();
        Optional<User> user =
                supabaseUserService
                        .findLinkedUserOutsideCompanySso(supabaseId)
                        .filter(
                                u ->
                                        !ANONYMOUS
                                                .toString()
                                                .equalsIgnoreCase(u.getAuthenticationType()));
        if (cacheable) user.ifPresent(u -> signInCache.put(u, readAt));
        return user;
    }

    private static boolean isCompanySignIn(Jwt jwt) {
        Map<String, Object> app = jwt.getClaimAsMap("app_metadata");
        return CompanySsoClaims.isSaml(jwt)
                || (app != null && String.valueOf(app.get("provider")).startsWith("sso:"));
    }

    private boolean validateRequiredClaims(Jwt jwt) {
        boolean isAnonymous = isAnonymous(jwt);
        if (!isAnonymous && isBlank(jwt.getClaimAsString("email"))) {
            return false;
        }

        String[] requiredClaims = {"iss", "aud", "exp", "iat", "sub", "role", "aal", "session_id"};
        for (String claim : requiredClaims) {
            switch (claim) {
                case "iss", "sub", "role", "aal", "session_id" -> {
                    if (isBlank(jwt.getClaimAsString(claim))) {
                        return false;
                    }
                }
                case "aud" -> {
                    List<String> audience = jwt.getClaimAsStringList(claim);
                    if (audience == null || audience.isEmpty()) {
                        return false;
                    }
                }
                case "exp", "iat" -> {
                    Instant timestamp = jwt.getClaimAsInstant(claim);
                    if (timestamp == null) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    private User getOrCreateUser(Jwt jwt) throws AuthenticationException {
        UUID supabaseId = UUID.fromString(jwt.getSubject());
        String email = jwt.getClaimAsString("email");
        Object metaObj = jwt.getClaims().get("app_metadata");
        @SuppressWarnings("unchecked")
        Map<String, Object> appMetadata =
                (metaObj instanceof Map<?, ?>) ? (Map<String, Object>) metaObj : null;

        try {
            // One statement resolves the local User and proves its auth.users row still exists, so
            // a deleted Supabase account falls through to the not-found path below.
            Optional<User> linkedUser = supabaseUserService.findLinkedUser(supabaseId);
            if (linkedUser.isPresent()) {
                User user = linkedUser.get();
                if (!ANONYMOUS.toString().equalsIgnoreCase(user.getAuthenticationType())) {
                    return user;
                }
                // Upgrade path needs the live row to tell whether Supabase still calls them a
                // guest.
                SupabaseUser supabaseUser = supabaseUserService.getUser(supabaseId);
                return supabaseUser.isAnonymous()
                        ? user
                        : upgradeAnonymousUser(user, supabaseUser, jwt);
            }

            // No linked row: provision one, but only for a Supabase user this server can see.
            supabaseUserService.getUser(supabaseId);
            return createUser(jwt, supabaseId, email, appMetadata);
        } catch (UserNotFoundException e) {
            throw new InvalidBearerTokenException("User not found", e);
        } catch (InvalidBearerTokenException e) {
            throw e;
        } catch (IllegalArgumentException e) {
            throw new InvalidBearerTokenException(
                    "Invalid authentication method: " + e.getMessage(), e);
        } catch (Exception e) {
            log.error("Failed to process user authentication for {}", supabaseId, e);
            throw new AuthenticationFailureException("Failed to process user authentication", e);
        }
    }

    /** Promote a local anonymous user to the real provider+email carried on the JWT. */
    @Transactional
    protected User upgradeAnonymousUser(User user, SupabaseUser supabaseUser, Jwt jwt) {
        AuthenticationType newType = resolveUpgradedAuthType(jwt);
        log.info(
                "Upgrading anonymous user {} to {} (Supabase email: {})",
                user.getId(),
                newType,
                LogRedactionUtils.redactEmail(supabaseUser.getEmail()));
        user.setAuthenticationType(newType);
        if (isNotBlank(supabaseUser.getEmail())) {
            user.setEmail(supabaseUser.getEmail());
            user.setUsername(supabaseUser.getEmail());
        }
        try {
            // Give the account its own team rather than the shared Default team.
            return saasTeamService.saveUserWithPersonalTeam(user);
        } catch (DataIntegrityViolationException e) {
            log.warn(
                    "Email collision upgrading anonymous user {} to {}: {}",
                    user.getId(),
                    LogRedactionUtils.redactEmail(supabaseUser.getEmail()),
                    e.getMessage());
            throw new AuthenticationFailureException(
                    "Cannot upgrade anonymous account: email already in use", e);
        }
    }

    /** Maps Supabase's {@code amr} claim to an {@link AuthenticationType}; defaults to WEB. */
    private AuthenticationType resolveUpgradedAuthType(Jwt jwt) {
        try {
            Object raw = jwt.getClaims().get("amr");
            if (!(raw instanceof List<?> amrList) || amrList.isEmpty()) {
                return WEB;
            }
            Object first = amrList.getFirst();
            if (!(first instanceof Map<?, ?> entry)) {
                return WEB;
            }
            Object methodObj = entry.get("method");
            if (methodObj == null) {
                return WEB;
            }
            String method = methodObj.toString().toLowerCase(Locale.ROOT);
            for (AmrMethod amr : AmrMethod.values()) {
                if (amr.getMethod().equals(method)) {
                    return switch (amr) {
                        case OAUTH, SSO_SAML -> OAUTH2;
                        default -> WEB;
                    };
                }
            }
            return WEB;
        } catch (Exception e) {
            log.debug("Could not resolve upgraded auth type from amr claim; defaulting to WEB", e);
            return WEB;
        }
    }

    @Transactional
    protected User createUser(
            Jwt jwt, UUID supabaseId, String email, Map<String, Object> appMetadata) {

        User newUser = new User();
        AuthenticationType authenticationType = WEB;
        String roleId = USER.getRoleId();

        if (isAnonymous(jwt)) {
            email = ANON_PREFIX + jwt.getSubject();
            authenticationType = ANONYMOUS;
            roleId = LIMITED_API_USER.getRoleId();
        } else {
            if (appMetadata == null || !appMetadata.containsKey("provider")) {
                throw new AuthenticationFailureException(
                        "Missing provider in app_metadata for non-anonymous user");
            }

            String provider = String.valueOf(appMetadata.get("provider"));
            // "email" is the password / magic-link flow; everything else Supabase exposes is an
            // external IdP (OAuth or SAML). Treat unknown non-email providers as OAUTH2 rather
            // than silently downgrading to WEB.
            if (provider != null && !provider.isBlank() && !"email".equalsIgnoreCase(provider)) {
                authenticationType = OAUTH2;
            }

            if (isNotBlank(email)) {
                newUser.setEmail(email);
            }
            if (email != null && email.startsWith(ANON_PREFIX)) {
                throw new AuthenticationFailureException(
                        "Invalid email format for non-anonymous user");
            }
        }

        newUser.setUsername(email);
        newUser.setEnabled(true);
        newUser.setFirstLogin(true);
        newUser.setRoleName(roleId);
        // No shared Default team; a per-user personal team is assigned after save (team_id
        // nullable).
        newUser.setAuthenticationType(authenticationType);
        newUser.setSupabaseId(supabaseId);
        newUser.addAuthority(new Authority(roleId, newUser));

        // Create or fetch the auth.users mirror row.
        try {
            boolean isAnon = isAnonymous(jwt);
            supabaseUserService.createSupabaseUser(supabaseId, isAnon ? null : email, isAnon);
        } catch (DataIntegrityViolationException ignored) {
            // Concurrent creation; fall through, the row exists.
        } catch (Exception e) {
            throw new AuthenticationFailureException("Failed to create SupabaseUser", e);
        }

        // Guests get NO team: the editor is free and needs none. Everyone else is provisioned
        // atomically, so a user visible to a parallel request always already has one.
        try {
            return saasTeamService.provisionUser(newUser, !isAnonymous(jwt));
        } catch (DataIntegrityViolationException dup) {
            // Provisioning is serialised per account, so this is a collision on another unique
            // column (e.g. email); adopt our row if one exists.
            return userService
                    .findBySupabaseId(supabaseId)
                    .orElseThrow(
                            () ->
                                    new AuthenticationFailureException(
                                            "User creation conflict, but unable to find existing user",
                                            dup));
        }
    }

    private boolean apiKeyAuthenticated(HttpServletRequest request) throws AuthenticationException {
        Authentication existing = SecurityContextHolder.getContext().getAuthentication();
        if (existing != null && existing.isAuthenticated()) {
            return true;
        }

        String apiKey = request.getHeader("X-API-KEY");
        if (isBlank(apiKey)) {
            return false;
        }

        // Resolves the multi-key table then the legacy key, records per-key usage, and yields a
        // label for the processor's document-source attribution.
        Optional<ApiKeyAuthentication> resolved = apiKeyAuthenticationService.authenticate(apiKey);
        if (resolved.isEmpty()) {
            throw new InvalidBearerTokenException("Invalid API Key.");
        }
        User user = resolved.get().user();

        userService.trackApiKeyFirstUse(user);

        ApiKeyAuthenticationToken authToken =
                new ApiKeyAuthenticationToken(user, apiKey, resolved.get().authorities());
        SecurityContextHolder.getContext().setAuthentication(authToken);
        if (resolved.get().auditLabel() != null) {
            MDC.put(ApiKeyAuthenticationService.AUDIT_LABEL_MDC_KEY, resolved.get().auditLabel());
        }
        return true;
    }

    private static boolean isAnonymous(Jwt jwt) {
        return Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous"));
    }
}
