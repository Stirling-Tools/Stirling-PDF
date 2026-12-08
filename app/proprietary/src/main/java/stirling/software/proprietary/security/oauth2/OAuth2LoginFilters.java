package stirling.software.proprietary.security.oauth2;

import java.util.List;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.Filter;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.GrantedAuthoritiesMapper;
import stirling.software.common.security.web.SecurityContextRepository;
import stirling.software.common.security.web.SessionAuthenticationStrategy;
import stirling.software.proprietary.security.configuration.LoginProtocolFilters;
import stirling.software.proprietary.security.oauth2.client.ClientRegistrationRepository;
import stirling.software.proprietary.security.oauth2.client.HttpSessionOAuth2AuthorizationRequestRepository;
import stirling.software.proprietary.security.oauth2.client.OAuth2AuthorizationRequestRedirectFilter;
import stirling.software.proprietary.security.oauth2.client.OAuth2LoginAuthenticationFilter;
import stirling.software.proprietary.security.service.CustomOAuth2UserService;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;

/** Main's {@code http.oauth2Login(...)}: authorization redirect and code callback filters. */
@ApplicationScoped
@ConditionalOnProperty(prefix = "security", name = "oauth2.enabled", havingValue = "true")
public class OAuth2LoginFilters implements LoginProtocolFilters {

    private final ClientRegistrationRepository registrations;
    private final GrantedAuthoritiesMapper userAuthoritiesMapper;
    private final ApplicationProperties applicationProperties;
    private final LoginAttemptService loginAttemptService;
    private final UserService userService;
    private final JwtServiceInterface jwtService;
    private final UserLicenseSettingsService licenseSettingsService;
    private final HttpSessionOAuth2AuthorizationRequestRepository requestRepository =
            new HttpSessionOAuth2AuthorizationRequestRepository();

    public OAuth2LoginFilters(
            ClientRegistrationRepository registrations,
            GrantedAuthoritiesMapper userAuthoritiesMapper,
            ApplicationProperties applicationProperties,
            LoginAttemptService loginAttemptService,
            UserService userService,
            JwtServiceInterface jwtService,
            UserLicenseSettingsService licenseSettingsService) {
        this.registrations = registrations;
        this.userAuthoritiesMapper = userAuthoritiesMapper;
        this.applicationProperties = applicationProperties;
        this.loginAttemptService = loginAttemptService;
        this.userService = userService;
        this.jwtService = jwtService;
        this.licenseSettingsService = licenseSettingsService;
    }

    @Override
    public List<Filter> requestFilters() {
        return List.of(
                new OAuth2AuthorizationRequestRedirectFilter(
                        new TauriAuthorizationRequestResolver(registrations), requestRepository));
    }

    @Override
    public List<Filter> responseFilters(
            SecurityContextRepository repository, SessionAuthenticationStrategy sessionStrategy) {
        ApplicationProperties.Security.OAUTH2 oauth2 =
                applicationProperties.getSecurity().getOauth2();
        OAuth2LoginAuthenticationFilter filter =
                new OAuth2LoginAuthenticationFilter(
                        registrations,
                        requestRepository,
                        new CustomOAuth2UserService(oauth2, userService, loginAttemptService),
                        userAuthoritiesMapper);
        filter.setAuthenticationSuccessHandler(
                new CustomOAuth2AuthenticationSuccessHandler(
                        loginAttemptService,
                        oauth2,
                        userService,
                        jwtService,
                        licenseSettingsService,
                        applicationProperties));
        filter.setAuthenticationFailureHandler(new CustomOAuth2AuthenticationFailureHandler());
        filter.setSecurityContextRepository(repository);
        filter.setSessionAuthenticationStrategy(sessionStrategy);
        return List.of(filter);
    }

    @Override
    public List<String> permittedPaths() {
        return List.of(
                "/login",
                OAuth2LoginAuthenticationFilter.DEFAULT_FILTER_PROCESSES_URI,
                "/login?error");
    }
}
