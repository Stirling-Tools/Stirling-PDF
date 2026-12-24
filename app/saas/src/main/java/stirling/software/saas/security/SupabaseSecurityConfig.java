package stirling.software.saas.security;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Collectors;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.oauth2.server.resource.web.access.BearerTokenAccessDeniedHandler;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.CorsPaths;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.RequestUriUtils;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.TeamService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.saas.accountlink.DeviceCredentialAuthenticationFilter;
import stirling.software.saas.controller.OpenAiAppsChallengeController;
import stirling.software.saas.service.SaasTeamService;
import stirling.software.saas.service.SupabaseUserService;
import stirling.software.saas.sso.CompanySsoClaims;

/** Stateless Supabase-JWT security chain. */
@Slf4j
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
@Profile("saas")
@Order(1)
@RequiredArgsConstructor
public class SupabaseSecurityConfig {

    private final UserService userService;
    private final TeamService teamService;
    private final SupabaseUserService supabaseUserService;
    private final SaasTeamService saasTeamService;
    private final ApplicationProperties applicationProperties;
    private final ApiKeyAuthenticationService apiKeyAuthenticationService;
    private final Environment environment;

    @org.springframework.beans.factory.annotation.Autowired
    private stirling.software.saas.sso.CompanySsoPolicy companySsoPolicy;

    @Value("${app.supabase.issuer:}")
    private String issuer;

    /** Optional audience claim to enforce. Empty means do not validate the {@code aud} claim. */
    @Value("${app.supabase.expected-aud:}")
    private String expectedAud;

    /** Clock skew tolerance (seconds) applied to the {@code exp} claim. */
    @Value("${app.supabase.clock-skew-seconds:120}")
    private long clockSkewSeconds;

    @Value("${stirling.billing.account-link.enabled:false}")
    private boolean accountLinkEnabled;

    @Bean
    SecurityFilterChain saasSecurityFilterChain(
            HttpSecurity http,
            JwtDecoder jwtDecoder,
            ObjectProvider<DeviceCredentialAuthenticationFilter> deviceCredentialFilterProvider)
            throws Exception {
        // CSRF protection intentionally disabled: this chain is bearer-token only (Supabase JWT in
        // Authorization header / X-API-KEY) with SessionCreationPolicy.STATELESS, so there is no
        // cookie- or session-bound credential a cross-site request could ride on. Re-enabling CSRF
        // would require synchronizer tokens which don't make sense for a stateless JSON API.
        // lgtm[java/spring-disabled-csrf-protection]
        http.csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(
                        auth ->
                                auth.requestMatchers(HttpMethod.OPTIONS, "/**")
                                        .permitAll()
                                        .requestMatchers(
                                                "/actuator/health",
                                                "/api/v1/config/**",
                                                OpenAiAppsChallengeController.PATH)
                                        .permitAll()
                                        .requestMatchers("/api/v1/company-sso/**")
                                        .permitAll()
                                        // Account-link connect handshake: an instance calls these
                                        // before it holds any credential, so there is nothing to
                                        // authenticate with yet. Neither grants anything on its
                                        // own — /request records an intent a human must approve,
                                        // and /claim requires a secret only the instance that
                                        // created the request has ever held.
                                        .requestMatchers(
                                                HttpMethod.POST,
                                                "/api/v1/account-link/connect/request",
                                                "/api/v1/account-link/connect/claim")
                                        .permitAll()
                                        // These tracking endpoints verify a license proof or a
                                        // scoped registration secret without creating a user
                                        // session.
                                        .requestMatchers(
                                                HttpMethod.POST,
                                                "/api/v1/server-license/registrations",
                                                "/api/v1/server-license/registrations/sync")
                                        .permitAll()
                                        // Static legal documents, read before agreeing to them,
                                        // which can be before the reader has an account.
                                        .requestMatchers(HttpMethod.GET, "/api/v1/legal/*")
                                        .permitAll()
                                        .requestMatchers(
                                                req ->
                                                        RequestUriUtils.isStaticResource(
                                                                        req.getContextPath(),
                                                                        req.getRequestURI())
                                                                || RequestUriUtils
                                                                        .isPublicAuthEndpoint(
                                                                                req.getRequestURI(),
                                                                                req
                                                                                        .getContextPath())
                                                                || RequestUriUtils.isFrontendRoute(
                                                                        req.getContextPath(),
                                                                        req.getRequestURI()))
                                        .permitAll()
                                        .anyRequest()
                                        .authenticated())
                .addFilterBefore(
                        new SupabaseAuthenticationFilter(
                                        teamService,
                                        userService,
                                        supabaseUserService,
                                        saasTeamService,
                                        jwtDecoder,
                                        apiKeyAuthenticationService)
                                .withCompanySsoPolicy(companySsoPolicy),
                        BearerTokenAuthenticationFilter.class)
                .exceptionHandling(
                        ex ->
                                ex.authenticationEntryPoint(
                                                new BearerTokenAuthenticationEntryPoint())
                                        .accessDeniedHandler(new BearerTokenAccessDeniedHandler()))
                .oauth2ResourceServer(
                        oauth ->
                                oauth.jwt(
                                        jwt ->
                                                jwt.decoder(jwtDecoder)
                                                        .jwtAuthenticationConverter(
                                                                SupabaseSecurityConfig
                                                                        ::toAuthentication)));

        // Device-credential auth for linked self-hosted instances (combined billing).
        // The filter bean exists only when stirling.billing.account-link.enabled=true; when off it
        // is absent here, so the instance surface cannot authenticate at all until release.
        DeviceCredentialAuthenticationFilter deviceFilter =
                deviceCredentialFilterProvider.getIfAvailable();
        if (deviceFilter != null) {
            http.addFilterBefore(deviceFilter, BearerTokenAuthenticationFilter.class);
        }

        return http.build();
    }

    @Bean
    JwtDecoder jwtDecoder() {
        return supabaseDecoder(false);
    }

    @Bean(defaultCandidate = false)
    @ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
    JwtDecoder supabaseMcpDecoder() {
        return supabaseDecoder(true);
    }

    private JwtDecoder supabaseDecoder(boolean mcp) {
        String issuerError = validateIssuer(issuer);
        if (issuerError != null) {
            log.warn(
                    "{} saas profile is active but JWTs cannot be validated. Set SAAS_DB_PROJECT_REF"
                            + " (or app.supabase.issuer) in application-saas.properties or via env.",
                    issuerError);
            // Build a decoder that will reject every token; failing closed is safer than failing
            // open when configuration is incomplete.
            final String reason = issuerError;
            return token -> {
                throw new org.springframework.security.oauth2.jwt.JwtException(reason);
            };
        }
        String jwks = issuer + "/.well-known/jwks.json";
        log.info("Configuring JWT decoder with JWKS: {}", jwks);
        NimbusJwtDecoder decoder =
                NimbusJwtDecoder.withJwkSetUri(jwks)
                        .jwsAlgorithm(SignatureAlgorithm.RS256)
                        .jwsAlgorithm(SignatureAlgorithm.ES256)
                        .build();
        var validator =
                new SupabaseTokenValidator(
                        issuer, expectedAud, Duration.ofSeconds(clockSkewSeconds));
        decoder.setJwtValidator(mcp ? validator::validateMcp : validator);
        if (mcp) {
            log.info("MCP validates its own audience and binds accounts to issuer='{}'", issuer);
        } else if (expectedAud == null || expectedAud.isBlank()) {
            log.info(
                    "JWT validation: enforcing issuer='{}' and exp (skew={}s); aud check disabled",
                    issuer,
                    clockSkewSeconds);
        } else {
            log.info(
                    "JWT validation: enforcing issuer='{}', aud='{}', and exp (skew={}s)",
                    issuer,
                    expectedAud,
                    clockSkewSeconds);
        }
        return decoder;
    }

    /** Returns {@code null} if the issuer URL is usable, otherwise a short reason string. */
    static String validateIssuer(String issuer) {
        if (issuer == null || issuer.isBlank()) {
            return "app.supabase.issuer is not set;";
        }
        URI uri;
        try {
            uri = new URI(issuer);
        } catch (URISyntaxException e) {
            return "app.supabase.issuer is not a valid URI (" + issuer + ");";
        }
        String host = uri.getHost();
        if (host == null || host.isBlank() || host.startsWith(".")) {
            return "app.supabase.issuer has an empty host ("
                    + issuer
                    + "); likely SAAS_DB_PROJECT_REF is unset;";
        }
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
            return "app.supabase.issuer must be http(s) (" + issuer + ");";
        }
        return null;
    }

    /** Validates iss, exp (with clock-skew) and optionally aud on a decoded Supabase JWT. */
    static final class SupabaseTokenValidator implements OAuth2TokenValidator<Jwt> {
        private final String expectedIssuer;
        private final String expectedAudienceOrNull;
        private final Duration skew;

        SupabaseTokenValidator(
                String expectedIssuer, String expectedAudienceOrNull, Duration skew) {
            this.expectedIssuer = Objects.requireNonNull(expectedIssuer, "expectedIssuer");
            this.expectedAudienceOrNull =
                    (expectedAudienceOrNull != null && !expectedAudienceOrNull.isBlank())
                            ? expectedAudienceOrNull
                            : null;
            this.skew = Objects.requireNonNull(skew, "skew");
        }

        @Override
        public OAuth2TokenValidatorResult validate(Jwt token) {
            return validate(token, false);
        }

        OAuth2TokenValidatorResult validateMcp(Jwt token) {
            return validate(token, true);
        }

        private OAuth2TokenValidatorResult validate(Jwt token, boolean mcp) {
            String clientId = token.getClaimAsString("client_id");
            boolean connectedApp = clientId != null && !clientId.isBlank();
            if (!mcp && connectedApp) {
                return OAuth2TokenValidatorResult.failure(
                        new OAuth2Error(
                                "invalid_token",
                                "App tokens are only valid for MCP; use an API key or sign in",
                                null));
            }
            List<OAuth2Error> errors = new ArrayList<>();

            String iss = token.getIssuer() != null ? token.getIssuer().toString() : null;
            if (iss == null || !iss.equals(expectedIssuer)) {
                errors.add(new OAuth2Error("invalid_token", "Invalid issuer: " + iss, null));
            }

            Instant exp = token.getExpiresAt();
            if (exp == null) {
                errors.add(new OAuth2Error("invalid_token", "Missing exp claim", null));
            } else if (exp.isBefore(Instant.now().minus(skew))) {
                errors.add(new OAuth2Error("invalid_token", "Token expired at " + exp, null));
            }

            // MCP already checked its resource audience. Only SAML browser tokens are forwarded
            // to the web API, where the web audience must also match.
            if (expectedAudienceOrNull != null
                    && (!mcp || (!connectedApp && CompanySsoClaims.isSaml(token)))) {
                List<String> aud = token.getAudience();
                if (aud == null || !aud.contains(expectedAudienceOrNull)) {
                    errors.add(
                            new OAuth2Error(
                                    "invalid_token",
                                    "Missing/invalid audience: " + expectedAudienceOrNull,
                                    null));
                }
            }

            return errors.isEmpty()
                    ? OAuth2TokenValidatorResult.success()
                    : OAuth2TokenValidatorResult.failure(errors);
        }
    }

    /**
     * Loopback on any port, as Spring origin patterns. Only added outside production; see {@link
     * #corsConfigurationSource()}.
     */
    private static final List<String> LOOPBACK_ANY_PORT =
            List.of("http://localhost:[*]", "http://127.0.0.1:[*]");

    /**
     * The surface a linked self-hosted instance calls from its own browser with the signed-in
     * admin's Supabase JWT, mirroring the frontend's {@code apiClient.saas}. Its origin is whatever
     * the customer deployed on, so these cannot be served by an allow-list. See {@link
     * #linkedInstanceCors()}.
     *
     * <p>Each hosts cloud-only endpoints, which is what makes a prefix safe here: billing,
     * procurement, legal documents and the team's roster of linked instances have no self-hosted
     * equivalent. Anything the instance also serves itself belongs on {@code apiClient.local}
     * instead of here.
     *
     * <p>Only the {@code instances} half of account-link is listed. The {@code connect/*} handshake
     * never reaches a browser on the customer's origin: the instance backend calls {@code request}
     * and {@code claim} server-side, and the approval page is served by us.
     */
    private static final List<String> LINKED_INSTANCE_PATHS =
            List.of(
                    "/api/v1/payg/**",
                    "/api/v1/procurement/**",
                    "/api/v1/legal/**",
                    "/api/v1/account-link/instances/**");

    /**
     * Profiles that mean "a developer's machine or a preview environment", never the production
     * deployment. Production runs the bare {@code saas} profile.
     */
    private static final List<String> NON_PRODUCTION_PROFILES = List.of("dev", "staging", "local");

    private boolean isNonProduction() {
        for (String profile : environment.getActiveProfiles()) {
            if (NON_PRODUCTION_PROFILES.contains(profile)) {
                return true;
            }
        }
        return false;
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration cfg = new CorsConfiguration();
        boolean operatorOverride =
                applicationProperties.getSystem() != null
                        && applicationProperties.getSystem().getCorsAllowedOrigins() != null
                        && !applicationProperties.getSystem().getCorsAllowedOrigins().isEmpty();
        List<String> configuredOrigins =
                operatorOverride
                        ? applicationProperties.getSystem().getCorsAllowedOrigins()
                        : List.of(
                                "http://localhost:3000",
                                "http://localhost:5173",
                                "http://localhost:8080",
                                "https://stirling.com",
                                "https://app.stirling.com",
                                "https://api.stirling.com");
        // Always allow the desktop (Tauri) app's webview origins so the bundled
        // desktop client can reach the cloud backend regardless of the operator's
        // configured web origins. A browser can never present a tauri:// (or
        // tauri.localhost) origin, so these are desktop-app identities — safe to
        // allow alongside allowCredentials=true. Mirrors core WebMvcConfig.
        List<String> origins = new ArrayList<>(configuredOrigins);
        for (String desktopOrigin :
                List.of("tauri://localhost", "http://tauri.localhost", "https://tauri.localhost")) {
            if (!origins.contains(desktopOrigin)) {
                origins.add(desktopOrigin);
            }
        }
        // Outside production, allow loopback on ANY port. Several dev servers run side by side
        // (editor, saas web app, one per flavour under test) and their ports move, so pinning a
        // list means every new local environment shows up as an opaque CORS failure. Unlike a
        // wildcard subdomain, a wildcard port on loopback cannot be taken over: nothing but this
        // machine can answer on it, so there is no lapsed-DNS or abandoned-vhost risk. Absent in
        // production, where the profile check below is false.
        if (!operatorOverride && isNonProduction()) {
            origins.addAll(LOOPBACK_ANY_PORT);
            log.info(
                    "Non-production profile active: allowing loopback CORS origins on any port {}",
                    LOOPBACK_ANY_PORT);
        }
        // Loopback port wildcards are exempt: the warning below is about hostname takeover, which
        // does not apply to an origin only this machine can serve.
        if (origins.stream()
                .filter(o -> !LOOPBACK_ANY_PORT.contains(o))
                .anyMatch(o -> o.contains("*"))) {
            log.warn(
                    "CORS origins contain a wildcard paired with allowCredentials=true: {}."
                            + " Wildcard subdomains can be taken over by an attacker (lapsed DNS,"
                            + " abandoned vhost) and would receive credentialed responses. Pin to"
                            + " specific hostnames.",
                    origins);
        }
        cfg.setAllowedOriginPatterns(origins);
        cfg.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        cfg.setAllowedHeaders(
                List.of(
                        "Authorization",
                        "Content-Type",
                        "X-Requested-With",
                        "Accept",
                        "Origin",
                        "X-API-KEY",
                        "X-Browser-Id",
                        // MCP Streamable HTTP headers, for browser-based MCP clients
                        "MCP-Protocol-Version",
                        "Mcp-Method",
                        "Mcp-Name",
                        "Mcp-Session-Id"));
        cfg.setExposedHeaders(
                List.of(
                        "WWW-Authenticate",
                        "Mcp-Session-Id",
                        "X-Stirling-Skipped-Field-Edits",
                        "X-Stirling-Skipped-Field-Edits-Total",
                        "X-Stirling-Detected-Fields"));
        cfg.setAllowCredentials(true);
        cfg.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource allowListed = new UrlBasedCorsConfigurationSource();
        for (String pathPattern : CorsPaths.CROSS_ORIGIN_PATTERNS) {
            allowListed.registerCorsConfiguration(pathPattern, cfg);
        }
        if (!accountLinkEnabled) {
            return allowListed;
        }

        UrlBasedCorsConfigurationSource linked = new UrlBasedCorsConfigurationSource();
        CorsConfiguration linkedCfg = linkedInstanceCors();
        for (String path : LINKED_INSTANCE_PATHS) {
            linked.registerCorsConfiguration(path, linkedCfg);
        }
        // Split by origin, not by path: our own frontends call these same paths and need the
        // allow-list policy, which is wider on headers, methods and credentials. Only an origin it
        // would have rejected falls through to the linked-instance config.
        return request -> {
            String origin = request.getHeader(HttpHeaders.ORIGIN);
            // Only the API and doc paths registered above resolve; anything else (static
            // resources, views) gets no CORS config so those responses stay cacheable.
            CorsConfiguration known = allowListed.getCorsConfiguration(request);
            if (known == null) {
                return null;
            }
            if (origin == null || known.checkOrigin(origin) != null) {
                return known;
            }
            CorsConfiguration fallback = linked.getCorsConfiguration(request);
            return fallback != null ? fallback : known;
        };
    }

    /**
     * Any-origin CORS for the reads a linked self-hosted instance makes from its own browser, whose
     * origin cannot be known in advance. Only origins the allow-list rejects ever reach this;
     * anything already allow-listed keeps the credentialed config.
     *
     * <p>Safe only because it carries no credentials: this chain is bearer-token only and nothing
     * in the SaaS module reads a cookie, so the browser attaches no ambient authority and a hostile
     * page has nothing to ride on. The same reasoning already justifies disabling CSRF here.
     * Authorisation is unchanged; this decides only who may read the response.
     */
    private static CorsConfiguration linkedInstanceCors() {
        CorsConfiguration cfg = new CorsConfiguration();
        cfg.setAllowedOrigins(List.of(CorsConfiguration.ALL));
        cfg.setAllowedMethods(List.of("GET", "POST", "PATCH", "OPTIONS"));
        cfg.setAllowedHeaders(List.of("Authorization", "Content-Type", "Accept"));
        cfg.setAllowCredentials(false);
        cfg.setMaxAge(3600L);
        return cfg;
    }

    /**
     * Maps Supabase JWT claims onto Spring Security authorities. Package-private static so unit
     * tests can call it directly without instantiating the full security config.
     */
    static AbstractAuthenticationToken toAuthentication(Jwt jwt) {
        List<GrantedAuthority> authorities = new ArrayList<>();

        // Transient (non-persisted) authorities for the JWT principal. Use
        // SimpleGrantedAuthority rather than the @Entity Authority class.
        boolean isAnonymous = Boolean.TRUE.equals(jwt.getClaimAsBoolean("is_anonymous"));
        String supabaseRole = jwt.getClaimAsString("role");
        if (supabaseRole != null && !supabaseRole.isBlank()) {
            authorities.add(new SimpleGrantedAuthority("ROLE_" + supabaseRole));
        }
        String appRole = jwt.getClaimAsString("app_role");
        if (appRole != null && !appRole.isBlank()) {
            authorities.add(new SimpleGrantedAuthority("ROLE_" + appRole.toUpperCase(Locale.ROOT)));
        }
        authorities.add(
                new SimpleGrantedAuthority(isAnonymous ? "ROLE_LIMITED_API_USER" : "ROLE_USER"));

        List<String> perms = jwt.getClaimAsStringList("permissions");
        if (perms != null) {
            perms.stream()
                    .filter(p -> p != null && !p.isBlank())
                    .map(p -> new SimpleGrantedAuthority("PERM_" + p))
                    .forEach(authorities::add);
        }

        String email = jwt.getClaimAsString("email");
        String supabaseId = jwt.getSubject();
        if (log.isDebugEnabled()) {
            log.debug(
                    "JWT accepted: email='{}', supabaseId='{}', authorities='{}'",
                    email,
                    supabaseId,
                    authorities.stream()
                            .map(GrantedAuthority::getAuthority)
                            .collect(Collectors.joining(",")));
        }
        // BearerTokenAuthenticationFilter overwrites the context SupabaseAuthenticationFilter
        // built; carry its resolved User across so instanceof-User authorization keeps working.
        User user = null;
        Authentication existing = SecurityContextHolder.getContext().getAuthentication();
        if (existing instanceof EnhancedJwtAuthenticationToken enhanced
                && supabaseId != null
                && supabaseId.equals(enhanced.getSupabaseId())
                && enhanced.getPrincipal() instanceof User existingUser) {
            user = existingUser;
        }
        return new EnhancedJwtAuthenticationToken(
                jwt,
                user == null ? authorities : user.getAuthorities(),
                user == null ? email : user.getUsername(),
                supabaseId,
                user);
    }
}
