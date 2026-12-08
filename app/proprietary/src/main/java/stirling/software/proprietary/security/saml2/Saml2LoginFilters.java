package stirling.software.proprietary.security.saml2;

import java.util.List;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.servlet.Filter;

import stirling.software.common.annotations.ConditionalOnProperty;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.security.web.SecurityContextRepository;
import stirling.software.common.security.web.SessionAuthenticationStrategy;
import stirling.software.proprietary.security.configuration.LoginProtocolFilters;
import stirling.software.proprietary.security.saml2.sp.HttpSessionSaml2AuthenticationRequestRepository;
import stirling.software.proprietary.security.saml2.sp.OpenSaml5AuthenticationProvider;
import stirling.software.proprietary.security.saml2.sp.OpenSaml5AuthenticationRequestResolver;
import stirling.software.proprietary.security.saml2.sp.RelyingPartyRegistrationRepository;
import stirling.software.proprietary.security.saml2.sp.Saml2MetadataFilter;
import stirling.software.proprietary.security.saml2.sp.Saml2WebSsoAuthenticationFilter;
import stirling.software.proprietary.security.saml2.sp.Saml2WebSsoAuthenticationRequestFilter;
import stirling.software.proprietary.security.service.JwtServiceInterface;
import stirling.software.proprietary.security.service.LoginAttemptService;
import stirling.software.proprietary.security.service.UserService;
import stirling.software.proprietary.service.UserLicenseSettingsService;

/**
 * Main's {@code http.saml2Login(...).saml2Metadata(...)}: metadata, AuthnRequest and ACS filters.
 */
@ApplicationScoped
@ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
public class Saml2LoginFilters implements LoginProtocolFilters {

    private final RelyingPartyRegistrationRepository registrations;
    private final OpenSaml5AuthenticationRequestResolver requestResolver;
    private final ApplicationProperties applicationProperties;
    private final LoginAttemptService loginAttemptService;
    private final UserService userService;
    private final JwtServiceInterface jwtService;
    private final UserLicenseSettingsService licenseSettingsService;
    private final HttpSessionSaml2AuthenticationRequestRepository requestRepository =
            new HttpSessionSaml2AuthenticationRequestRepository();

    public Saml2LoginFilters(
            RelyingPartyRegistrationRepository registrations,
            OpenSaml5AuthenticationRequestResolver requestResolver,
            ApplicationProperties applicationProperties,
            LoginAttemptService loginAttemptService,
            UserService userService,
            JwtServiceInterface jwtService,
            UserLicenseSettingsService licenseSettingsService) {
        this.registrations = registrations;
        this.requestResolver = requestResolver;
        this.applicationProperties = applicationProperties;
        this.loginAttemptService = loginAttemptService;
        this.userService = userService;
        this.jwtService = jwtService;
        this.licenseSettingsService = licenseSettingsService;
    }

    @Override
    public List<Filter> requestFilters() {
        return List.of(
                new Saml2MetadataFilter(registrations),
                new Saml2WebSsoAuthenticationRequestFilter(requestResolver, requestRepository));
    }

    @Override
    public List<Filter> responseFilters(
            SecurityContextRepository repository, SessionAuthenticationStrategy sessionStrategy) {
        OpenSaml5AuthenticationProvider provider = new OpenSaml5AuthenticationProvider();
        provider.setResponseAuthenticationConverter(
                new CustomSaml2ResponseAuthenticationConverter(userService));
        Saml2WebSsoAuthenticationFilter filter =
                new Saml2WebSsoAuthenticationFilter(registrations, requestRepository, provider);
        filter.setAuthenticationSuccessHandler(
                new CustomSaml2AuthenticationSuccessHandler(
                        loginAttemptService,
                        applicationProperties.getSecurity().getSaml2(),
                        userService,
                        jwtService,
                        licenseSettingsService,
                        applicationProperties));
        filter.setAuthenticationFailureHandler(new CustomSaml2AuthenticationFailureHandler());
        filter.setSecurityContextRepository(repository);
        filter.setSessionAuthenticationStrategy(sessionStrategy);
        return List.of(filter);
    }

    @Override
    public List<String> permittedPaths() {
        return List.of("/login", "/login/saml2/sso/*", "/login?error");
    }
}
