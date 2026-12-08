package stirling.software.proprietary.mcp.security;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

import io.quarkus.runtime.Startup;

import jakarta.annotation.PostConstruct;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Instance;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.configuration.Environment;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.AccessDeniedHandler;
import stirling.software.common.security.BadJwtException;
import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.JwtDecoder;
import stirling.software.common.security.SimpleGrantedAuthority;
import stirling.software.common.security.oauth2.BearerTokenAccessDeniedHandler;
import stirling.software.common.security.oauth2.BearerTokenAuthenticationFilter;
import stirling.software.common.security.oauth2.BearerTokenResolver;
import stirling.software.common.security.oauth2.DelegatingOAuth2TokenValidator;
import stirling.software.common.security.oauth2.JwtAuthenticationConverter;
import stirling.software.common.security.oauth2.JwtGrantedAuthoritiesConverter;
import stirling.software.common.security.oauth2.JwtValidators;
import stirling.software.common.security.oauth2.OAuth2ProtectedResourceMetadata;
import stirling.software.common.security.oauth2.OAuth2ProtectedResourceMetadataFilter;
import stirling.software.common.security.oauth2.OAuth2TokenValidator;
import stirling.software.common.security.oauth2.OAuth2TokenValidatorResult;
import stirling.software.common.security.oauth2.SignatureAlgorithm;
import stirling.software.common.security.web.AccessDeniedHandlerImpl;
import stirling.software.common.security.web.AuthorizationFilter;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.common.security.web.RequestMatcher;
import stirling.software.common.security.web.SecurityChainBuilder;
import stirling.software.common.security.web.SecurityFilterChain;
import stirling.software.common.security.web.SecurityFilterChainProvider;
import stirling.software.common.util.Beans;
import stirling.software.proprietary.mcp.oauth.McpBuiltinJwtDecoder;
import stirling.software.proprietary.mcp.oauth.McpOAuthMetadataController;
import stirling.software.proprietary.mcp.oauth.McpOAuthService;
import stirling.software.proprietary.mcp.oauth.McpTokenMinter;
import stirling.software.proprietary.security.resource.NimbusJwtDecoder;
import stirling.software.proprietary.security.service.UserService;

/**
 * MCP security chain: validates JWTs (JWKS + RFC 8707 audience), maps scope claims to authorities,
 * and fails closed when the issuer is unset.
 */
@Slf4j
@Startup
@ApplicationScoped
@ConditionalOnProperty(name = "mcp.enabled", havingValue = "true")
public class McpSecurityConfig implements SecurityFilterChainProvider {

    /** Main's {@code @Order(0)}: ahead of the SAML (1) and app (2) chains. */
    static final int ORDER = 0;

    private static final String BASE_PATH = "/mcp";

    /** RFC 9728 protected-resource metadata; clients insert the resource path after it. */
    private static final String RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";

    private final ApplicationProperties applicationProperties;
    private final UserService userService;
    private final Instance<CorsConfigurationSource> corsConfigurationSource;
    private final Instance<McpTokenMinter> tokenMinter;
    private final Instance<McpOAuthService> oauthService;
    private final Environment environment;

    public McpSecurityConfig(
            ApplicationProperties applicationProperties,
            UserService userService,
            Instance<CorsConfigurationSource> corsConfigurationSource,
            Instance<McpTokenMinter> tokenMinter,
            Instance<McpOAuthService> oauthService,
            Environment environment) {
        this.applicationProperties = applicationProperties;
        this.userService = userService;
        this.corsConfigurationSource = corsConfigurationSource;
        this.tokenMinter = tokenMinter;
        this.oauthService = oauthService;
        this.environment = environment;
    }

    @PostConstruct
    void validateConfigOnStartup() {
        if (isBuiltinMode() && environment.matchesProfiles("saas")) {
            throw new IllegalStateException(
                    "mcp.auth.mode=builtin is for self-hosted servers only; SaaS uses mode=oauth"
                            + " with Supabase.");
        }
        log.info("MCP server enabled - validating configuration:");
        List<McpConfigValidator.Finding> findings =
                new ArrayList<>(McpConfigValidator.validate(applicationProperties.getMcp()));
        findings.addAll(McpConfigValidator.validateResults(applicationProperties));
        for (McpConfigValidator.Finding finding : findings) {
            if (finding.severity() == McpConfigValidator.Severity.WARN) {
                log.warn("MCP config: {}", finding.message());
            } else {
                log.info("MCP config: {}", finding.message());
            }
        }
    }

    @Override
    public List<SecurityFilterChain> securityFilterChains() {
        ApplicationProperties.Mcp.Auth auth = applicationProperties.getMcp().getAuth();
        if (isApiKeyMode()) {
            return List.of(apiKeyFilterChain());
        }
        return List.of(oauthFilterChain(mcpJwtDecoder(), auth));
    }

    private boolean isApiKeyMode() {
        return "apikey".equalsIgnoreCase(applicationProperties.getMcp().getAuth().getMode());
    }

    private boolean isBuiltinMode() {
        return "builtin".equalsIgnoreCase(applicationProperties.getMcp().getAuth().getMode());
    }

    private SecurityChainBuilder baseChain(String name, List<String> paths) {
        // CSRF stays off: /mcp is a stateless API authenticated per request by a header.
        SecurityChainBuilder chain =
                SecurityChainBuilder.chain(
                        name, ORDER, RequestMatcher.paths(paths.toArray(String[]::new)));
        CorsConfigurationSource source = Beans.getIfAvailable(corsConfigurationSource);
        if (source != null) {
            chain.cors(source);
        }
        return chain;
    }

    private static AuthorizationFilter authorization() {
        return new AuthorizationFilter()
                .rule(
                        RequestMatcher.method("GET", "/.well-known/**"),
                        AuthorizationFilter.PERMIT_ALL)
                .rule(RequestMatcher.any(), AuthorizationFilter.AUTHENTICATED);
    }

    /** API-key chain: {@link McpApiKeyAuthFilter} validates a per-user key; otherwise 401. */
    private SecurityFilterChain apiKeyFilterChain() {
        // Claim the discovery paths too, or they fall through to the app chain and answer 401.
        return baseChain(
                        "mcp-apikey",
                        List.of(
                                BASE_PATH,
                                BASE_PATH + "/**",
                                RESOURCE_METADATA_PATH,
                                RESOURCE_METADATA_PATH + "/**",
                                McpOAuthMetadataController.METADATA_PATH,
                                McpOAuthMetadataController.METADATA_PATH + "/**"))
                .beforeAnonymous(
                        new McpNoOAuthMetadataFilter(), new McpApiKeyAuthFilter(userService))
                .exceptionHandling(
                        (request, response, ex) -> {
                            response.setStatus(401);
                            response.setHeader(
                                    "WWW-Authenticate", "Bearer realm=\"Stirling MCP (API key)\"");
                            response.setContentType("application/json");
                            response.getWriter()
                                    .write(
                                            "{\"error\":\"unauthorized\",\"message\":\"Provide a valid Stirling API key via the X-API-KEY header (or Authorization: Bearer <key>). This server runs MCP in API-key mode and publishes no OAuth metadata; OAuth-only clients need mcp.auth.mode=builtin with built-in sign-in support, or mcp.auth.mode=oauth with a configured external identity provider.\"}");
                        },
                        new AccessDeniedHandlerImpl())
                .beforeAuthorization(
                        new McpRequestSizeFilter(
                                applicationProperties.getMcp().getMaxRequestBytes()))
                .authorize(authorization())
                .build();
    }

    /** OAuth2 resource-server chain (JWT, RFC 8707 audience, RFC 9728 metadata). */
    private SecurityFilterChain oauthFilterChain(
            JwtDecoder mcpJwtDecoder, ApplicationProperties.Mcp.Auth auth) {
        // RFC 9728 3.1: /mcp is discovered at {metadataPath}/mcp, so claim the subpaths too.
        // Builtin mode also fronts its public discovery documents; consent stays on the app chain.
        List<String> matchers =
                new ArrayList<>(
                        List.of(
                                BASE_PATH,
                                BASE_PATH + "/**",
                                RESOURCE_METADATA_PATH,
                                RESOURCE_METADATA_PATH + "/**"));
        if (isBuiltinMode()) {
            matchers.addAll(
                    List.of(
                            McpOAuthMetadataController.METADATA_PATH,
                            McpOAuthMetadataController.OPENID_PATH,
                            McpOAuthMetadataController.JWKS_PATH));
        }
        // Advertise the path-inserted form; RFC 9728 makes it canonical for a resource with a path.
        McpAuthenticationEntryPoint entryPoint =
                new McpAuthenticationEntryPoint(RESOURCE_METADATA_PATH + BASE_PATH);
        BearerTokenAuthenticationFilter bearer =
                new BearerTokenAuthenticationFilter(mcpJwtDecoder, mcpJwtAuthenticationConverter());
        bearer.setAuthenticationEntryPoint(entryPoint);
        BearerTokenResolver resolver = BearerTokenResolver.header();
        BearerTokenAccessDeniedHandler bearerDenied = new BearerTokenAccessDeniedHandler();
        AccessDeniedHandler defaultDenied = new AccessDeniedHandlerImpl();
        AccessDeniedHandler denied =
                (request, response, ex) -> {
                    boolean hasBearer;
                    try {
                        hasBearer = resolver.resolve(request) != null;
                    } catch (RuntimeException e) {
                        hasBearer = false;
                    }
                    (hasBearer ? bearerDenied : defaultDenied).handle(request, response, ex);
                };
        // Cap the body before auth, then bind the validated token to a Stirling user.
        return baseChain("mcp-oauth", matchers)
                .authenticate(
                        new OAuth2ProtectedResourceMetadataFilter(
                                builder -> buildResourceMetadata(builder, auth)),
                        new McpRequestSizeFilter(
                                applicationProperties.getMcp().getMaxRequestBytes()),
                        bearer,
                        // Builtin tokens carry the Stirling username in 'sub' by construction.
                        new McpUserBindingFilter(
                                userService,
                                isBuiltinMode() ? "sub" : auth.getUsernameClaim(),
                                isBuiltinMode() || auth.isRequireExistingAccount(),
                                !isBuiltinMode() && auth.isAutoProvisionUsers(),
                                auth.isMatchUnlinkedByUsername()))
                .exceptionHandling(entryPoint, denied)
                .authorize(authorization())
                .build();
    }

    /** Populate the RFC 9728 protected-resource metadata document from the configured auth. */
    private void buildResourceMetadata(
            OAuth2ProtectedResourceMetadata.Builder builder, ApplicationProperties.Mcp.Auth auth) {
        if (!auth.getResourceId().isBlank()) {
            builder.resource(auth.getResourceId());
        }
        if (isBuiltinMode()) {
            builder.authorizationServer(builtinIssuer(auth));
        } else if (!auth.getIssuerUri().isBlank()) {
            builder.authorizationServer(auth.getIssuerUri());
        }
        // Spring defaults this to true, wrongly telling clients tokens must be mTLS-bound.
        builder.tlsClientCertificateBoundAccessTokens(false);
        // Advertise the tool scopes only when enforced; IdPs that cannot mint them reject requests.
        if (applicationProperties.getMcp().isScopesEnabled()) {
            builder.scope("mcp.tools.read");
            builder.scope("mcp.tools.write");
        }
    }

    /** Issuer of the built-in authorization server: configured, else resource id minus /mcp. */
    private static String builtinIssuer(ApplicationProperties.Mcp.Auth auth) {
        String configured = stripTrailingSlash(auth.getBuiltin().getIssuer());
        if (!configured.isBlank()) {
            return configured;
        }
        String resourceId = stripTrailingSlash(auth.getResourceId());
        return resourceId.endsWith(BASE_PATH)
                ? resourceId.substring(0, resourceId.length() - BASE_PATH.length())
                : resourceId;
    }

    private static String stripTrailingSlash(String value) {
        String v = value == null ? "" : value.trim();
        return v.endsWith("/") ? v.substring(0, v.length() - 1) : v;
    }

    JwtDecoder mcpJwtDecoder() {
        ApplicationProperties.Mcp.Auth auth = applicationProperties.getMcp().getAuth();
        if (isBuiltinMode()) {
            return builtinJwtDecoder(tokenMinter.get(), oauthService.get(), auth);
        }
        if (auth.getIssuerUri().isBlank()) {
            // Fail-closed decoder: rejects every token until the issuer is set.
            return token -> {
                throw new BadJwtException("mcp.auth.issuer-uri is not configured");
            };
        }
        return new LazyIssuerJwtDecoder(() -> buildIssuerDecoder(auth));
    }

    private NimbusJwtDecoder buildIssuerDecoder(ApplicationProperties.Mcp.Auth auth) {
        String jwksUri = auth.getJwksUri();
        // Supabase's newer signing keys are ES256; older IdPs sign with RS256.
        NimbusJwtDecoder decoder =
                (jwksUri.isBlank()
                                ? NimbusJwtDecoder.withIssuerLocation(auth.getIssuerUri())
                                : NimbusJwtDecoder.withJwkSetUri(jwksUri))
                        .jwsAlgorithms(
                                algorithms -> {
                                    algorithms.add(SignatureAlgorithm.RS256);
                                    algorithms.add(SignatureAlgorithm.ES256);
                                })
                        .build();
        OAuth2TokenValidator<Jwt> defaultValidators =
                JwtValidators.createDefaultWithIssuer(auth.getIssuerUri());
        OAuth2TokenValidator<Jwt> combined =
                new DelegatingOAuth2TokenValidator<>(
                        defaultValidators,
                        new McpAudienceValidator(
                                auth.getResourceId(), auth.getAcceptedAudiences()));
        decoder.setJwtValidator(combined);
        return decoder;
    }

    /** Verifies our own tokens locally, then applies the usual issuer and RFC 8707 checks. */
    private static JwtDecoder builtinJwtDecoder(
            McpTokenMinter minter, McpOAuthService oauth, ApplicationProperties.Mcp.Auth auth) {
        McpBuiltinJwtDecoder decoder = new McpBuiltinJwtDecoder(minter);
        OAuth2TokenValidator<Jwt> validators =
                new DelegatingOAuth2TokenValidator<>(
                        JwtValidators.createDefaultWithIssuer(builtinIssuer(auth)),
                        // Minted with the slash trimmed, so validate against the same form.
                        new McpAudienceValidator(
                                stripTrailingSlash(auth.getResourceId()),
                                auth.getAcceptedAudiences()));
        return token -> {
            Jwt jwt = decoder.decode(token);
            OAuth2TokenValidatorResult result = validators.validate(jwt);
            if (result.hasErrors()) {
                throw new BadJwtException(result.getErrors().iterator().next().getDescription());
            }
            // Revoking a connected app must end its access tokens too, not just refreshes.
            if (!oauth.isGrantActive(
                    jwt.getSubject(),
                    jwt.getClaimAsString("client_id"),
                    jwt.getClaimAsString(McpTokenMinter.GRANT_ID_CLAIM))) {
                throw new BadJwtException("Access for this app has been revoked.");
            }
            return jwt;
        };
    }

    private JwtAuthenticationConverter mcpJwtAuthenticationConverter() {
        JwtGrantedAuthoritiesConverter scopes = new JwtGrantedAuthoritiesConverter();
        scopes.setAuthorityPrefix("SCOPE_");
        scopes.setAuthoritiesClaimName("scope");
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(
                jwt -> {
                    Collection<GrantedAuthority> out = new ArrayList<>(scopes.convert(jwt));
                    List<String> aud = jwt.getAudience();
                    if (aud != null) {
                        for (String a : aud) {
                            out.add(new SimpleGrantedAuthority("AUDIENCE_" + a));
                        }
                    }
                    return out;
                });
        return converter;
    }
}
