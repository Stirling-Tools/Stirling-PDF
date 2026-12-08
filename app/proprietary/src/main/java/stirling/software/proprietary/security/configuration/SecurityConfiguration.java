package stirling.software.proprietary.security.configuration;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import io.quarkus.arc.properties.UnlessBuildProperty;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Instance;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Named;
import jakarta.inject.Singleton;
import jakarta.servlet.Filter;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.LogoutHandler;
import stirling.software.common.security.PasswordEncoder;
import stirling.software.common.security.PersistentTokenRepository;
import stirling.software.common.security.ProviderManager;
import stirling.software.common.security.web.AccessDeniedHandlerImpl;
import stirling.software.common.security.web.AuthorizationFilter;
import stirling.software.common.security.web.BrowserRequestMatcher;
import stirling.software.common.security.web.CookieClearingLogoutHandler;
import stirling.software.common.security.web.CorsConfiguration;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.common.security.web.DaoAuthenticationProvider;
import stirling.software.common.security.web.DelegatingAuthenticationEntryPoint;
import stirling.software.common.security.web.DelegatingSecurityContextRepository;
import stirling.software.common.security.web.HeaderWriterFilter;
import stirling.software.common.security.web.HttpSessionSecurityContextRepository;
import stirling.software.common.security.web.LoginUrlAuthenticationEntryPoint;
import stirling.software.common.security.web.LogoutFilter;
import stirling.software.common.security.web.PersistentTokenBasedRememberMeServices;
import stirling.software.common.security.web.RememberMeAuthenticationFilter;
import stirling.software.common.security.web.RequestAttributeSecurityContextRepository;
import stirling.software.common.security.web.RequestMatcher;
import stirling.software.common.security.web.SecurityChainBuilder;
import stirling.software.common.security.web.SecurityContextLogoutHandler;
import stirling.software.common.security.web.SecurityContextRepository;
import stirling.software.common.security.web.SecurityFilterChain;
import stirling.software.common.security.web.SecurityFilterChainProvider;
import stirling.software.common.security.web.SessionAuthenticationStrategy;
import stirling.software.common.security.web.SimpleUrlLogoutSuccessHandler;
import stirling.software.common.security.web.StrictHttpFirewall;
import stirling.software.common.security.web.UrlBasedCorsConfigurationSource;
import stirling.software.common.security.web.UsernamePasswordAuthenticationFilter;
import stirling.software.common.util.RequestUriUtils;
import stirling.software.proprietary.security.CustomAuthenticationFailureHandler;
import stirling.software.proprietary.security.CustomAuthenticationSuccessHandler;
import stirling.software.proprietary.security.CustomLogoutSuccessHandler;
import stirling.software.proprietary.security.JwtAuthenticationEntryPoint;
import stirling.software.proprietary.security.database.repository.JPATokenRepositoryImpl;
import stirling.software.proprietary.security.database.repository.PersistentLoginRepository;
import stirling.software.proprietary.security.filter.IPRateLimitingFilter;
import stirling.software.proprietary.security.filter.JwtAuthenticationFilter;
import stirling.software.proprietary.security.filter.UserAuthenticationFilter;
import stirling.software.proprietary.security.oauth2.OAuth2LoginFilters;
import stirling.software.proprietary.security.saml2.Saml2LoginFilters;
import stirling.software.proprietary.security.scim.ScimTokenFilter;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.CustomUserDetailsService;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.AiUserDataService;

/**
 * Self-hosted security: the SAML chain (order 1) and the app chain (order 2), built the way main's
 * Spring {@code HttpSecurity} configuration built them.
 */
@Slf4j
@ApplicationScoped
@UnlessBuildProperty(name = "stirling.flavor", stringValue = "saas", enableIfMissing = true)
public class SecurityConfiguration implements SecurityFilterChainProvider {

    private static final int REMEMBER_ME_SECONDS = 14 * 24 * 60 * 60;

    private final CustomUserDetailsService userDetailsService;
    private final UserService userService;
    private final boolean loginEnabledValue;
    private final ApplicationProperties applicationProperties;
    private final ApplicationProperties.Security securityProperties;
    private final UserAuthenticationFilter userAuthenticationFilter;
    private final JwtServiceInterface jwtService;
    private final JwtAuthenticationEntryPoint jwtAuthenticationEntryPoint;
    private final LoginAttemptService loginAttemptService;
    private final PersistentLoginRepository persistentLoginRepository;
    private final PasswordEncoder passwordEncoder;
    private final AiUserDataService aiUserDataService;
    private final Instance<JwtAuthenticationFilter> jwtAuthenticationFilter;
    private final Instance<OAuth2LoginFilters> oauth2Login;
    private final Instance<Saml2LoginFilters> saml2Login;

    public SecurityConfiguration(
            PersistentLoginRepository persistentLoginRepository,
            CustomUserDetailsService userDetailsService,
            UserService userService,
            @Named("loginEnabled") boolean loginEnabledValue,
            ApplicationProperties applicationProperties,
            ApplicationProperties.Security securityProperties,
            UserAuthenticationFilter userAuthenticationFilter,
            JwtServiceInterface jwtService,
            JwtAuthenticationEntryPoint jwtAuthenticationEntryPoint,
            LoginAttemptService loginAttemptService,
            PasswordEncoder passwordEncoder,
            AiUserDataService aiUserDataService,
            Instance<JwtAuthenticationFilter> jwtAuthenticationFilter,
            Instance<OAuth2LoginFilters> oauth2Login,
            Instance<Saml2LoginFilters> saml2Login) {
        this.userDetailsService = userDetailsService;
        this.userService = userService;
        this.loginEnabledValue = loginEnabledValue;
        this.applicationProperties = applicationProperties;
        this.securityProperties = securityProperties;
        this.userAuthenticationFilter = userAuthenticationFilter;
        this.jwtService = jwtService;
        this.jwtAuthenticationEntryPoint = jwtAuthenticationEntryPoint;
        this.loginAttemptService = loginAttemptService;
        this.persistentLoginRepository = persistentLoginRepository;
        this.passwordEncoder = passwordEncoder;
        this.aiUserDataService = aiUserDataService;
        this.jwtAuthenticationFilter = jwtAuthenticationFilter;
        this.oauth2Login = oauth2Login;
        this.saml2Login = saml2Login;
    }

    /**
     * Allows non-ASCII header values (e.g. "Remote-User: Dvořák" from Authelia) while still
     * rejecting control characters; parameter values may also carry newlines.
     */
    @Produces
    @Singleton
    public StrictHttpFirewall httpFirewall() {
        StrictHttpFirewall firewall = new StrictHttpFirewall();
        Pattern allowedChars = Pattern.compile("[\\p{IsAssigned}&&[^\\p{IsControl}]]*");
        firewall.setAllowedHeaderValues(
                headerValue -> headerValue != null && allowedChars.matcher(headerValue).matches());
        Pattern allowedParamChars = Pattern.compile("[\\p{IsAssigned}&&[^\\p{IsControl}]\\r\\n]*");
        firewall.setAllowedParameterValues(
                parameterValue ->
                        parameterValue != null
                                && allowedParamChars.matcher(parameterValue).matches());
        return firewall;
    }

    @Produces
    @Singleton
    public CorsConfigurationSource corsConfigurationSource() {
        List<String> configuredOrigins = null;
        if (applicationProperties.getSystem() != null) {
            configuredOrigins = applicationProperties.getSystem().getCorsAllowedOrigins();
        }

        CorsConfiguration cfg = new CorsConfiguration();
        if (configuredOrigins != null && !configuredOrigins.isEmpty()) {
            cfg.setAllowedOriginPatterns(configuredOrigins);
            log.debug(
                    "CORS configured with allowed origin patterns from settings.yml: {}",
                    configuredOrigins);
        } else {
            cfg.setAllowedOriginPatterns(List.of("*"));
            log.info(
                    "No CORS allowed origins configured in settings.yml"
                            + " (system.corsAllowedOrigins); allowing all origins.");
        }
        cfg.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        cfg.setAllowedHeaders(
                List.of(
                        "Authorization",
                        "Content-Type",
                        "X-Requested-With",
                        "Accept",
                        "Origin",
                        "X-API-KEY",
                        "X-CSRF-TOKEN",
                        "X-XSRF-TOKEN",
                        "X-Browser-Id"));
        cfg.setExposedHeaders(
                List.of(
                        "WWW-Authenticate",
                        "X-Total-Count",
                        "X-Page-Number",
                        "X-Page-Size",
                        "Content-Disposition",
                        "Content-Type",
                        "X-Stirling-Skipped-Field-Edits",
                        "X-Stirling-Skipped-Field-Edits-Total",
                        "X-Stirling-Detected-Fields"));
        cfg.setAllowCredentials(true);
        cfg.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", cfg);
        return source;
    }

    @Override
    public List<SecurityFilterChain> securityFilterChains() {
        boolean samlStateful = loginEnabledValue && securityProperties.isSaml2Active();
        return List.of(
                configureSecurity(
                        "saml",
                        1,
                        RequestMatcher.paths("/saml2/**", "/login/saml2/**"),
                        samlStateful),
                configureSecurity("app", 2, RequestMatcher.any(), false));
    }

    private SecurityFilterChain configureSecurity(
            String name, int order, RequestMatcher matcher, boolean stateful) {
        SecurityChainBuilder chain =
                SecurityChainBuilder.chain(name, order, matcher)
                        .cors(corsConfigurationSource())
                        .frameOptions(frameOptions());

        if (!loginEnabledValue) {
            log.debug("Login is not enabled.");
            // Spring's default HttpSecurity: session-backed context and the stock /logout.
            SecurityContextRepository repository =
                    new DelegatingSecurityContextRepository(
                            new RequestAttributeSecurityContextRepository(),
                            new HttpSessionSecurityContextRepository());
            SecurityContextLogoutHandler contextLogout = new SecurityContextLogoutHandler();
            contextLogout.setSecurityContextRepository(repository);
            SimpleUrlLogoutSuccessHandler loggedOut = new SimpleUrlLogoutSuccessHandler();
            loggedOut.setDefaultTargetUrl("/login?logout");
            return chain.repository(repository)
                    .logout(
                            new LogoutFilter(
                                    defaultLogoutMatcher(), loggedOut, List.of(contextLogout)))
                    .authorize(
                            new AuthorizationFilter()
                                    .rule(RequestMatcher.any(), AuthorizationFilter.PERMIT_ALL))
                    .build();
        }

        SecurityContextRepository repository =
                stateful
                        ? new DelegatingSecurityContextRepository(
                                new RequestAttributeSecurityContextRepository(),
                                new HttpSessionSecurityContextRepository())
                        : new RequestAttributeSecurityContextRepository();
        SessionAuthenticationStrategy sessionStrategy =
                stateful
                        ? SessionAuthenticationStrategy.CHANGE_SESSION_ID
                        : SessionAuthenticationStrategy.NONE;
        chain.repository(repository);

        PersistentTokenBasedRememberMeServices rememberMe =
                new PersistentTokenBasedRememberMeServices(
                        UUID.randomUUID().toString(),
                        userDetailsService,
                        persistentTokenRepository());
        rememberMe.setTokenValiditySeconds(REMEMBER_ME_SECONDS);
        rememberMe.setUseSecureCookie(true);
        rememberMe.setParameter("remember-me");
        rememberMe.setCookieName("remember-me");
        rememberMe.setAlwaysRemember(false);

        SecurityContextLogoutHandler contextLogout = new SecurityContextLogoutHandler();
        contextLogout.setClearAuthentication(true);
        contextLogout.setInvalidateHttpSession(true);
        contextLogout.setSecurityContextRepository(repository);
        List<LogoutHandler> logoutHandlers =
                List.of(
                        new CookieClearingLogoutHandler(
                                "JSESSIONID", "remember-me", "stirling_jwt"),
                        rememberMe,
                        contextLogout);
        chain.logout(
                new LogoutFilter(
                        RequestMatcher.paths("/logout"),
                        new CustomLogoutSuccessHandler(
                                securityProperties,
                                jwtService,
                                aiUserDataService,
                                applicationProperties),
                        logoutHandlers));

        List<LoginProtocolFilters> protocols = new ArrayList<>();
        if (securityProperties.isOauth2Active()) {
            protocols.add(oauth2Login.get());
        }
        if (securityProperties.isSaml2Active()) {
            protocols.add(saml2Login.get());
        }
        // Spring order: IdP redirects, IdP responses, then the custom and form filters.
        List<Filter> authentication = new ArrayList<>();
        protocols.forEach(p -> authentication.addAll(p.requestFilters()));
        protocols.forEach(
                p -> authentication.addAll(p.responseFilters(repository, sessionStrategy)));
        // Main: SCIM before JWT, both before UserAuthenticationFilter, so SCIM's bearer wins.
        authentication.add(new ScimTokenFilter(securityProperties));
        authentication.add(jwtAuthenticationFilter.get());
        authentication.add(userAuthenticationFilter);
        List<String> permitted = new ArrayList<>();
        if (securityProperties.isUserPass()) {
            // v2 logs in through /api/v1/auth/login; /perform_login keeps /login a React route.
            UsernamePasswordAuthenticationFilter formLogin =
                    new UsernamePasswordAuthenticationFilter(
                            "/perform_login",
                            new ProviderManager(
                                    List.of(
                                            new DaoAuthenticationProvider(
                                                    userDetailsService, passwordEncoder))));
            formLogin.setAuthenticationSuccessHandler(
                    new CustomAuthenticationSuccessHandler(
                            loginAttemptService, userService, jwtService));
            formLogin.setAuthenticationFailureHandler(
                    new CustomAuthenticationFailureHandler(loginAttemptService, userService));
            formLogin.setRememberMeServices(rememberMe);
            formLogin.setSessionAuthenticationStrategy(sessionStrategy);
            formLogin.setSecurityContextRepository(repository);
            authentication.add(formLogin);
            permitted.addAll(List.of("/login", "/perform_login", "/login?error"));
        }
        protocols.forEach(p -> permitted.addAll(p.permittedPaths()));
        chain.authenticate(authentication.toArray(Filter[]::new));
        chain.rememberMe(new RememberMeAuthenticationFilter(rememberMe, repository));

        // API requests get the JWT entry point; browsers go to /login; the first mapping is
        // default.
        DelegatingAuthenticationEntryPoint entryPoint =
                new DelegatingAuthenticationEntryPoint()
                        .add(
                                request ->
                                        RequestUriUtils.isApiRequest(
                                                request.getContextPath(), request.getRequestURI()),
                                jwtAuthenticationEntryPoint);
        if (securityProperties.isUserPass() || !protocols.isEmpty()) {
            entryPoint.add(
                    new BrowserRequestMatcher(), new LoginUrlAuthenticationEntryPoint("/login"));
        }
        entryPoint.defaultEntryPoint(jwtAuthenticationEntryPoint);
        chain.exceptionHandling(entryPoint, new AccessDeniedHandlerImpl());

        AuthorizationFilter authorization = new AuthorizationFilter();
        if (!permitted.isEmpty()) {
            authorization.rule(exactUrls(permitted), AuthorizationFilter.PERMIT_ALL);
        }
        authorization
                .rule(
                        req -> {
                            String uri = req.getRequestURI();
                            String contextPath = req.getContextPath();
                            return RequestUriUtils.isStaticResource(contextPath, uri)
                                    || RequestUriUtils.isPublicAuthEndpoint(uri, contextPath)
                                    || RequestUriUtils.isFrontendRoute(contextPath, uri);
                        },
                        AuthorizationFilter.PERMIT_ALL)
                .rule(RequestMatcher.any(), AuthorizationFilter.AUTHENTICATED);
        return chain.authorize(authorization).build();
    }

    // Spring's permitAll() login URLs: exact path, or path plus query when the URL has one.
    private static RequestMatcher exactUrls(List<String> urls) {
        return request -> {
            String path = RequestMatcher.pathWithinApplication(request);
            String query = request.getQueryString();
            for (String url : urls) {
                if (url.contains("?") || url.contains("*")) {
                    if (url.contains("*") && RequestMatcher.pathMatches(url, path)) {
                        return true;
                    }
                    if (query != null && url.equals(path + "?" + query)) {
                        return true;
                    }
                } else if (url.equals(path)) {
                    return true;
                }
            }
            return false;
        };
    }

    // Spring's default logout with CSRF off: GET, POST, PUT or DELETE on /logout.
    private static RequestMatcher defaultLogoutMatcher() {
        return RequestMatcher.method("GET", "/logout")
                .or(RequestMatcher.method("POST", "/logout"))
                .or(RequestMatcher.method("PUT", "/logout"))
                .or(RequestMatcher.method("DELETE", "/logout"));
    }

    // Login disabled turns X-Frame-Options off so the UI can be embedded.
    private HeaderWriterFilter.FrameOptions frameOptions() {
        if (!loginEnabledValue) {
            return HeaderWriterFilter.FrameOptions.DISABLED;
        }
        String xFrameOption = securityProperties.getXFrameOptions();
        if ("DISABLED".equalsIgnoreCase(xFrameOption)) {
            return HeaderWriterFilter.FrameOptions.DISABLED;
        }
        if ("SAMEORIGIN".equalsIgnoreCase(xFrameOption)) {
            return HeaderWriterFilter.FrameOptions.SAMEORIGIN;
        }
        return HeaderWriterFilter.FrameOptions.DENY;
    }

    @Produces
    @Singleton
    public IPRateLimitingFilter rateLimitingFilter() {
        // Example limit TODO add config level
        int maxRequestsPerIp = 1000000;
        return new IPRateLimitingFilter(maxRequestsPerIp, maxRequestsPerIp);
    }

    @Produces
    @Singleton
    public PersistentTokenRepository persistentTokenRepository() {
        return new JPATokenRepositoryImpl(persistentLoginRepository);
    }

    @Produces
    @Singleton
    public JwtAuthenticationFilter jwtAuthenticationFilter(
            ApiKeyAuthenticationService apiKeyAuthenticationService) {
        return new JwtAuthenticationFilter(
                jwtService,
                userService,
                userDetailsService,
                jwtAuthenticationEntryPoint,
                securityProperties,
                apiKeyAuthenticationService);
    }
}
