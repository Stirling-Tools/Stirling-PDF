package stirling.software.proprietary.security.saml2.sp;

import org.opensaml.saml.saml2.core.Response;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationException;
import stirling.software.common.security.AuthenticationProvider;
import stirling.software.common.security.WebAuthenticationDetailsSource;
import stirling.software.common.security.web.AbstractAuthenticationProcessingFilter;
import stirling.software.common.security.web.RequestMatcher;

/** Spring's ACS filter with its token converter: SAMLResponse in, authenticated session out. */
public class Saml2WebSsoAuthenticationFilter extends AbstractAuthenticationProcessingFilter {

    public static final String PROCESSING_PREFIX = "/login/saml2/sso/";
    private static final String PROCESSING_PATH = "/login/saml2/sso";

    private final RelyingPartyRegistrationRepository registrations;
    private final Saml2AuthenticationRequestRepository<Saml2PostAuthenticationRequest> requests;
    private final AuthenticationProvider provider;
    private final WebAuthenticationDetailsSource detailsSource =
            new WebAuthenticationDetailsSource();

    public Saml2WebSsoAuthenticationFilter(
            RelyingPartyRegistrationRepository registrations,
            Saml2AuthenticationRequestRepository<Saml2PostAuthenticationRequest> requests,
            AuthenticationProvider provider) {
        super(RequestMatcher.paths(PROCESSING_PATH, PROCESSING_PREFIX + "*"));
        this.registrations = registrations;
        this.requests = requests;
        this.provider = provider;
    }

    @Override
    public Authentication attemptAuthentication(
            HttpServletRequest request, HttpServletResponse response)
            throws AuthenticationException {
        Saml2AuthenticationToken token = convert(request);
        if (token == null) {
            throw new Saml2AuthenticationException(
                    new Saml2Error(
                            Saml2ErrorCodes.RELYING_PARTY_REGISTRATION_NOT_FOUND,
                            "No relying party registration found"));
        }
        if (token.getDetails() == null) {
            token.setDetails(detailsSource.buildDetails(request));
        }
        requests.removeAuthenticationRequest(request, response);
        return provider.authenticate(token);
    }

    private Saml2AuthenticationToken convert(HttpServletRequest request) {
        if (request.getParameter("SAMLResponse") == null) {
            return null;
        }
        Saml2PostAuthenticationRequest stored = requests.loadAuthenticationRequest(request);
        if (stored != null && stored.getRelyingPartyRegistrationId() != null) {
            return token(
                    request,
                    registrations.findByRegistrationId(stored.getRelyingPartyRegistrationId()),
                    stored);
        }
        String registrationId =
                RelyingPartyRegistrationResolver.pathVariable(request, PROCESSING_PREFIX);
        if (registrationId != null) {
            return token(request, registrations.findByRegistrationId(registrationId), null);
        }
        String decoded = decode(request);
        Response response = OpenSamlSupport.deserialize(decoded);
        if (response.getIssuer() == null || response.getIssuer().getValue() == null) {
            throw new IllegalArgumentException("Response#Issuer cannot be null");
        }
        return token(
                request,
                registrations.findUniqueByAssertingPartyEntityId(response.getIssuer().getValue()),
                null);
    }

    private static Saml2AuthenticationToken token(
            HttpServletRequest request,
            RelyingPartyRegistration registration,
            Saml2PostAuthenticationRequest stored) {
        if (registration == null) {
            return null;
        }
        String decoded = decode(request);
        RelyingPartyRegistration resolved =
                RelyingPartyRegistrationResolver.resolvePlaceholders(request, registration);
        RelyingPartyRegistration forToken =
                registration
                        .mutate()
                        .entityId(resolved.getEntityId())
                        .assertionConsumerServiceLocation(
                                resolved.getAssertionConsumerServiceLocation())
                        .build();
        return new Saml2AuthenticationToken(forToken, decoded, stored);
    }

    private static String decode(HttpServletRequest request) {
        try {
            return OpenSamlSupport.samlDecode(
                    request.getParameter("SAMLResponse"), "GET".equals(request.getMethod()));
        } catch (Exception e) {
            throw new Saml2AuthenticationException(Saml2Error.invalidResponse(e.getMessage()), e);
        }
    }
}
