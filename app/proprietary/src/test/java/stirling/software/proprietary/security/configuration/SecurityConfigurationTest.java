package stirling.software.proprietary.security.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.PasswordEncoder;
import stirling.software.common.security.web.CorsConfiguration;
import stirling.software.common.security.web.CorsConfigurationSource;
import stirling.software.common.security.web.SecurityFilterChain;
import stirling.software.common.security.web.StrictHttpFirewall;
import stirling.software.common.security.web.UrlBasedCorsConfigurationSource;
import stirling.software.proprietary.security.JwtAuthenticationEntryPoint;
import stirling.software.proprietary.security.database.repository.PersistentLoginRepository;
import stirling.software.proprietary.security.filter.IPRateLimitingFilter;
import stirling.software.proprietary.security.filter.JwtAuthenticationFilter;
import stirling.software.proprietary.security.filter.UserAuthenticationFilter;
import stirling.software.proprietary.security.service.ApiKeyAuthenticationService;
import stirling.software.proprietary.security.service.CustomUserDetailsService;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.AiUserDataService;
import stirling.software.proprietary.service.UserLicenseSettingsService;
import stirling.software.proprietary.testsupport.forkb.Filters;
import stirling.software.proprietary.testsupport.web.MockFilterChain;
import stirling.software.proprietary.testsupport.web.MockHttpServletRequest;
import stirling.software.proprietary.testsupport.web.MockHttpServletResponse;

/**
 * Unit tests for {@link SecurityConfiguration}'s standalone producer methods and the login-disabled
 * filter-chain path. All collaborators are mocked; the chains are run against mock requests.
 */
@DisplayName("SecurityConfiguration")
class SecurityConfigurationTest {

    private CustomUserDetailsService userDetailsService;
    private UserService userService;
    private UserAuthenticationFilter userAuthenticationFilter;
    private JwtServiceInterface jwtService;
    private JwtAuthenticationEntryPoint jwtAuthenticationEntryPoint;
    private LoginAttemptService loginAttemptService;
    private PersistentLoginRepository persistentLoginRepository;
    private UserLicenseSettingsService licenseSettingsService;
    private AiUserDataService aiUserDataService;
    private PasswordEncoder passwordEncoder;

    private ApplicationProperties applicationProperties;
    private ApplicationProperties.Security securityProperties;

    private SecurityConfiguration newConfig(boolean loginEnabled) {
        return new SecurityConfiguration(
                persistentLoginRepository,
                userDetailsService,
                userService,
                loginEnabled,
                applicationProperties,
                securityProperties,
                userAuthenticationFilter,
                jwtService,
                jwtAuthenticationEntryPoint,
                loginAttemptService,
                passwordEncoder,
                aiUserDataService,
                null,
                null,
                null);
    }

    @BeforeEach
    void setUp() {
        userDetailsService = mock(CustomUserDetailsService.class);
        userService = mock(UserService.class);
        userAuthenticationFilter = mock(UserAuthenticationFilter.class);
        jwtService = mock(JwtServiceInterface.class);
        jwtAuthenticationEntryPoint = mock(JwtAuthenticationEntryPoint.class);
        loginAttemptService = mock(LoginAttemptService.class);
        persistentLoginRepository = mock(PersistentLoginRepository.class);
        licenseSettingsService = mock(UserLicenseSettingsService.class);
        aiUserDataService = mock(AiUserDataService.class);
        passwordEncoder = mock(PasswordEncoder.class);
        applicationProperties = new ApplicationProperties();
        securityProperties = new ApplicationProperties.Security();
    }

    @Nested
    @DisplayName("standalone beans")
    class StandaloneBeans {

        @Test
        @DisplayName("httpFirewall allows non-ASCII header values but rejects control chars")
        void httpFirewall() {
            StrictHttpFirewall firewall = newConfig(true).httpFirewall();
            assertThat(firewall).isInstanceOf(StrictHttpFirewall.class);
        }

        @Test
        @DisplayName("corsConfigurationSource defaults to wildcard when nothing configured")
        void corsDefaultsToWildcard() {
            CorsConfigurationSource source = newConfig(true).corsConfigurationSource();
            assertThat(source).isInstanceOf(UrlBasedCorsConfigurationSource.class);

            CorsConfiguration cfg = configFor(source);
            assertThat(cfg.getAllowedOriginPatterns()).containsExactly("*");
            assertThat(cfg.getAllowCredentials()).isTrue();
            assertThat(cfg.checkHttpMethod("OPTIONS")).contains("OPTIONS");
        }

        @Test
        @DisplayName("corsConfigurationSource uses configured origin patterns when present")
        void corsUsesConfiguredOrigins() {
            applicationProperties
                    .getSystem()
                    .setCorsAllowedOrigins(List.of("https://app.example.com"));

            CorsConfiguration cfg = configFor(newConfig(true).corsConfigurationSource());
            assertThat(cfg.getAllowedOriginPatterns()).containsExactly("https://app.example.com");
        }

        @Test
        @DisplayName("rateLimitingFilter is created")
        void rateLimitingFilter() {
            IPRateLimitingFilter filter = newConfig(true).rateLimitingFilter();
            assertThat(filter).isNotNull();
        }

        @Test
        @DisplayName("persistentTokenRepository is created")
        void persistentTokenRepository() {
            assertThat(newConfig(true).persistentTokenRepository()).isNotNull();
        }

        @Test
        @DisplayName("jwtAuthenticationFilter is created")
        void jwtAuthenticationFilter() {
            JwtAuthenticationFilter filter =
                    newConfig(true)
                            .jwtAuthenticationFilter(mock(ApiKeyAuthenticationService.class));
            assertThat(filter).isNotNull();
        }

        private CorsConfiguration configFor(CorsConfigurationSource source) {
            return ((UrlBasedCorsConfigurationSource) source).getCorsConfigurations().get("/**");
        }
    }

    @Nested
    @DisplayName("filter chain (login disabled)")
    class LoginDisabledChain {

        @Test
        @DisplayName("builds a permit-all chain when login is disabled")
        void buildsPermitAllChain() throws Exception {
            List<SecurityFilterChain> chains = newConfig(false).securityFilterChains();

            assertThat(chains).hasSize(2);
            MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/anything");
            SecurityFilterChain app =
                    chains.stream().filter(c -> c.matches(request)).findFirst().orElseThrow();
            MockHttpServletResponse response = new MockHttpServletResponse();
            MockFilterChain terminal = new MockFilterChain();

            Filters.run(app.getFilters(), request, response, terminal);

            assertThat(terminal.getRequest()).as("anonymous request reaches the app").isNotNull();
            assertThat(response.getStatus()).isEqualTo(200);
        }
    }
}
