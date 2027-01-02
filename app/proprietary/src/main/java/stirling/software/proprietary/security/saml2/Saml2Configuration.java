package stirling.software.proprietary.security.saml2;

import static stirling.software.common.util.ValidationUtils.isStringEmpty;

import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.UUID;

import org.opensaml.saml.saml2.core.AuthnRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.security.saml2.core.Saml2X509Credential;
import org.springframework.security.saml2.core.Saml2X509Credential.Saml2X509CredentialType;
import org.springframework.security.saml2.provider.service.authentication.logout.OpenSaml5LogoutResponseValidator;
import org.springframework.security.saml2.provider.service.registration.InMemoryRelyingPartyRegistrationRepository;
import org.springframework.security.saml2.provider.service.registration.RelyingPartyRegistration;
import org.springframework.security.saml2.provider.service.registration.RelyingPartyRegistrationRepository;
import org.springframework.security.saml2.provider.service.registration.Saml2MessageBinding;
import org.springframework.security.saml2.provider.service.web.authentication.OpenSaml5AuthenticationRequestResolver;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutRequestResolver;
import org.springframework.security.saml2.provider.service.web.authentication.logout.Saml2LogoutResponseFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;

import jakarta.servlet.http.HttpServletRequest;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.ApplicationProperties.Security.SAML2;
import stirling.software.proprietary.security.service.SsoLogoutService;
import stirling.software.proprietary.security.util.RedirectBaseUrl;

@Configuration
@Slf4j
@ConditionalOnProperty(value = "security.saml2.enabled", havingValue = "true")
@RequiredArgsConstructor
public class Saml2Configuration {

    public static final String SAML_SLO_PATH = "/logout/saml2/slo";

    private final ApplicationProperties applicationProperties;

    @Bean
    @ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
    public RelyingPartyRegistrationRepository relyingPartyRegistrations() throws Exception {
        SAML2 samlConf = applicationProperties.getSecurity().getSaml2();

        log.info(
                "Initializing SAML2 configuration with registration ID: {}",
                samlConf.getRegistrationId());

        // Load IdP certificate
        X509Certificate idpCert;
        try {
            Resource idpCertResource = samlConf.getIdpCert();
            log.info("Loading IdP certificate from: {}", idpCertResource.getDescription());
            if (!idpCertResource.exists()) {
                log.error(
                        "SAML2 IdP certificate not found at: {}", idpCertResource.getDescription());
                throw new IllegalStateException(
                        "SAML2 IdP certificate file does not exist: "
                                + idpCertResource.getDescription());
            }
            idpCert = CertificateUtils.readCertificate(idpCertResource);
            log.info(
                    "Successfully loaded IdP certificate. Subject: {}",
                    idpCert.getSubjectX500Principal().getName());
        } catch (Exception e) {
            log.error("Failed to load SAML2 IdP certificate: {}", e.getMessage(), e);
            throw new IllegalStateException("Failed to load SAML2 IdP certificate", e);
        }

        Saml2X509Credential verificationCredential = Saml2X509Credential.verification(idpCert);

        // Load SP private key and certificate
        Resource privateKeyResource = samlConf.getPrivateKey();
        Resource certificateResource = samlConf.getSpCert();

        log.info("Loading SP private key from: {}", privateKeyResource.getDescription());
        if (!privateKeyResource.exists()) {
            log.error("SAML2 SP private key not found at: {}", privateKeyResource.getDescription());
            throw new IllegalStateException(
                    "SAML2 SP private key file does not exist: "
                            + privateKeyResource.getDescription());
        }

        log.info("Loading SP certificate from: {}", certificateResource.getDescription());
        if (!certificateResource.exists()) {
            log.error(
                    "SAML2 SP certificate not found at: {}", certificateResource.getDescription());
            throw new IllegalStateException(
                    "SAML2 SP certificate file does not exist: "
                            + certificateResource.getDescription());
        }

        Saml2X509Credential signingCredential;
        try {
            signingCredential =
                    new Saml2X509Credential(
                            CertificateUtils.readPrivateKey(privateKeyResource),
                            CertificateUtils.readCertificate(certificateResource),
                            Saml2X509CredentialType.SIGNING);
            log.info("Successfully loaded SP credentials");
        } catch (Exception e) {
            log.error("Failed to load SAML2 SP credentials: {}", e.getMessage(), e);
            throw new IllegalStateException("Failed to load SAML2 SP credentials", e);
        }

        String override = samlConf.getRedirectBaseUrl();
        if (!isStringEmpty(override) && RedirectBaseUrl.parse(override).isEmpty()) {
            log.error(
                    "Ignoring security.saml2.redirectBaseUrl '{}': expected an absolute http(s) URL"
                            + " such as https://pdf.example.com",
                    override);
        }
        String backendUrl =
                RedirectBaseUrl.overrideOr(
                                override, applicationProperties.getSystem().getBackendUrl())
                        .orElse(null);
        if (backendUrl == null) {
            backendUrl = "{baseUrl}"; // Fallback to Spring's auto-resolution
            log.warn(
                    "system.backendUrl not configured - SAML metadata will use request-based URLs. Set system.backendUrl for production use.");
        } else {
            log.info("Using configured base URL for SAML: {}", backendUrl);
        }

        String entityId =
                backendUrl + "/saml2/service-provider-metadata/" + samlConf.getRegistrationId();
        String acsLocation = backendUrl + "/login/saml2/sso/{registrationId}";
        // Standard Spring SLO endpoint; IdPs set up with the old "/login" value still land
        // safely via LegacySamlLogoutResponseFilter
        String spSloLocation = backendUrl + SAML_SLO_PATH;

        RelyingPartyRegistration rp =
                RelyingPartyRegistration.withRegistrationId(samlConf.getRegistrationId())
                        .signingX509Credentials(c -> c.add(signingCredential))
                        .entityId(entityId)
                        // IdPs may answer by either binding; Spring rejects one not listed here
                        .singleLogoutServiceBindings(
                                b -> {
                                    b.add(Saml2MessageBinding.POST);
                                    b.add(Saml2MessageBinding.REDIRECT);
                                })
                        .singleLogoutServiceLocation(spSloLocation)
                        .singleLogoutServiceResponseLocation(spSloLocation)
                        .assertionConsumerServiceBinding(Saml2MessageBinding.POST)
                        .assertionConsumerServiceLocation(acsLocation)
                        .authnRequestsSigned(true)
                        .assertingPartyMetadata(
                                metadata ->
                                        metadata.entityId(samlConf.getIdpIssuer())
                                                .verificationX509Credentials(
                                                        c -> c.add(verificationCredential))
                                                .singleSignOnServiceBinding(
                                                        Saml2MessageBinding.POST)
                                                .singleSignOnServiceLocation(
                                                        samlConf.getIdpSingleLoginUrl())
                                                .singleLogoutServiceBinding(
                                                        Saml2MessageBinding.POST)
                                                .singleLogoutServiceLocation(
                                                        samlConf.getIdpSingleLogoutUrl())
                                                .wantAuthnRequestsSigned(true))
                        .build();

        log.info(
                "SAML2 configuration initialized successfully. Registration ID: {}, IdP: {}",
                samlConf.getRegistrationId(),
                samlConf.getIdpIssuer());
        return new InMemoryRelyingPartyRegistrationRepository(rp);
    }

    @Bean
    @ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
    public OpenSaml5AuthenticationRequestResolver authenticationRequestResolver(
            RelyingPartyRegistrationRepository relyingPartyRegistrationRepository) {
        OpenSaml5AuthenticationRequestResolver resolver =
                new OpenSaml5AuthenticationRequestResolver(relyingPartyRegistrationRepository);

        resolver.setRelayStateResolver(
                request -> {
                    String tauriParam = request.getParameter("tauri");
                    if (!"1".equals(tauriParam)) {
                        return null;
                    }
                    String nonce = request.getParameter("nonce");
                    return TauriSamlUtils.buildRelayState(nonce);
                });

        resolver.setAuthnRequestCustomizer(
                customizer -> {
                    HttpServletRequest request = customizer.getRequest();
                    AuthnRequest authnRequest = customizer.getAuthnRequest();

                    // Generate a unique AuthnRequest ID for each SAML request
                    authnRequest.setID("ARQ" + UUID.randomUUID().toString().substring(1));

                    logAuthnRequestDetails(authnRequest);
                    logHttpRequestDetails(request);
                });
        return resolver;
    }

    @Bean
    @ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
    public Saml2LogoutRequestResolver saml2LogoutRequestResolver(
            RelyingPartyRegistrationRepository relyingPartyRegistrationRepository) {
        return new StirlingSaml2LogoutRequestResolver(
                relyingPartyRegistrationRepository,
                applicationProperties.getSecurity().getSaml2().getRegistrationId());
    }

    @Bean
    @ConditionalOnProperty(name = "security.saml2.enabled", havingValue = "true")
    public SamlLogoutRequestStore samlLogoutRequestStore() {
        return new SamlLogoutRequestStore();
    }

    // Validates the IdP's LogoutResponse; the user is already logged out locally by then
    public static Saml2LogoutResponseFilter logoutResponseFilter(
            RelyingPartyRegistrationRepository registrations,
            SamlLogoutRequestStore store,
            SsoLogoutService ssoLogoutService) {
        Saml2LogoutResponseFilter filter =
                new Saml2LogoutResponseFilter(
                        registrations,
                        new OpenSaml5LogoutResponseValidator(),
                        (request, response, authentication) ->
                                response.sendRedirect(ssoLogoutService.samlLandingUrl(request)));
        filter.setLogoutRequestRepository(store);
        filter.setLogoutRequestMatcher(
                PathPatternRequestMatcher.withDefaults().matcher(SAML_SLO_PATH));
        return filter;
    }

    private static void logAuthnRequestDetails(AuthnRequest authnRequest) {
        String message =
                """
                        AuthnRequest:

                        ID: {}
                        Issuer: {}
                        IssueInstant: {}
                        AssertionConsumerService (ACS) URL: {}
                        """;
        log.debug(
                message,
                authnRequest.getID(),
                authnRequest.getIssuer() != null ? authnRequest.getIssuer().getValue() : null,
                authnRequest.getIssueInstant(),
                authnRequest.getAssertionConsumerServiceURL());

        if (authnRequest.getNameIDPolicy() != null) {
            log.debug("NameIDPolicy Format: {}", authnRequest.getNameIDPolicy().getFormat());
        }
    }

    private static void logHttpRequestDetails(HttpServletRequest request) {
        log.debug("HTTP Headers: ");
        Collections.list(request.getHeaderNames())
                .forEach(
                        headerName ->
                                log.debug("{}: {}", headerName, request.getHeader(headerName)));
        String message =
                """
                        HTTP Request Method: {}
                        Session ID: {}
                        Request Path: {}
                        Query String: {}
                        Remote Address: {}

                        SAML Request Parameters:

                        SAMLRequest: {}
                        RelayState: {}
                        """;
        log.debug(
                message,
                request.getMethod(),
                request.getSession().getId(),
                request.getRequestURI(),
                request.getQueryString(),
                request.getRemoteAddr(),
                request.getParameter("SAMLRequest"),
                request.getParameter("RelayState"));
    }
}
