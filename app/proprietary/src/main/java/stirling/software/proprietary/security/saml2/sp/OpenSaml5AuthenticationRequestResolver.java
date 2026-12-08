package stirling.software.proprietary.security.saml2.sp;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import java.util.function.Consumer;

import org.opensaml.saml.saml2.core.AuthnRequest;
import org.opensaml.saml.saml2.core.Issuer;
import org.opensaml.saml.saml2.core.NameIDPolicy;

import jakarta.servlet.http.HttpServletRequest;

import stirling.software.common.util.Converter;

/** Spring's OpenSaml5AuthenticationRequestResolver for the POST binding our registration uses. */
public class OpenSaml5AuthenticationRequestResolver {

    static final String AUTHENTICATE_PREFIX = "/saml2/authenticate/";
    private static final String AUTHENTICATE_PATH = "/saml2/authenticate";

    private final RelyingPartyRegistrationResolver registrations;
    private Converter<HttpServletRequest, String> relayStateResolver =
            request -> UUID.randomUUID().toString();
    private Consumer<AuthnRequestContext> authnRequestCustomizer = context -> {};

    public OpenSaml5AuthenticationRequestResolver(RelyingPartyRegistrationRepository repository) {
        this.registrations = new RelyingPartyRegistrationResolver(repository);
        OpenSamlSupport.initialize();
    }

    public void setRelayStateResolver(Converter<HttpServletRequest, String> relayStateResolver) {
        this.relayStateResolver = relayStateResolver;
    }

    public void setAuthnRequestCustomizer(Consumer<AuthnRequestContext> customizer) {
        this.authnRequestCustomizer = customizer;
    }

    public Saml2PostAuthenticationRequest resolve(HttpServletRequest request) {
        String registrationId =
                RelyingPartyRegistrationResolver.pathVariable(request, AUTHENTICATE_PREFIX);
        if (registrationId == null && AUTHENTICATE_PATH.equals(path(request))) {
            registrationId = request.getParameter("registrationId");
        }
        if (registrationId == null) {
            return null;
        }
        RelyingPartyRegistration registration = registrations.resolve(request, registrationId);
        if (registration == null) {
            return null;
        }
        AuthnRequest authnRequest = OpenSamlSupport.build(AuthnRequest.DEFAULT_ELEMENT_NAME);
        authnRequest.setForceAuthn(Boolean.FALSE);
        authnRequest.setIsPassive(Boolean.FALSE);
        authnRequest.setProtocolBinding(registration.getAssertionConsumerServiceBinding().getUrn());
        Issuer issuer = OpenSamlSupport.build(Issuer.DEFAULT_ELEMENT_NAME);
        issuer.setValue(registration.getEntityId());
        authnRequest.setIssuer(issuer);
        authnRequest.setDestination(
                registration.getAssertingPartyMetadata().getSingleSignOnServiceLocation());
        authnRequest.setAssertionConsumerServiceURL(
                registration.getAssertionConsumerServiceLocation());
        if (registration.getNameIdFormat() != null) {
            NameIDPolicy policy = OpenSamlSupport.build(NameIDPolicy.DEFAULT_ELEMENT_NAME);
            policy.setFormat(registration.getNameIdFormat());
            authnRequest.setNameIDPolicy(policy);
        }
        authnRequest.setIssueInstant(Instant.now());
        authnRequestCustomizer.accept(new AuthnRequestContext(request, registration, authnRequest));
        if (authnRequest.getID() == null) {
            authnRequest.setID("ARQ" + UUID.randomUUID().toString().substring(1));
        }
        String relayState = relayStateResolver.convert(request);
        if (registration.getAssertingPartyMetadata().getSingleSignOnServiceBinding()
                == Saml2MessageBinding.REDIRECT) {
            // Our registration pins POST; Spring's redirect binding is listed in part 2.
            throw new Saml2Exception("Only the HTTP-POST binding is supported");
        }
        if (registration.getAssertingPartyMetadata().getWantAuthnRequestsSigned()
                || registration.isAuthnRequestsSigned()) {
            OpenSamlSupport.sign(
                    authnRequest,
                    registration.getSigningX509Credentials(),
                    registration.getAssertingPartyMetadata().getSigningAlgorithms());
        }
        String xml = OpenSamlSupport.serialize(authnRequest, false);
        return Saml2PostAuthenticationRequest.withRelyingPartyRegistration(registration)
                .samlRequest(OpenSamlSupport.samlEncode(xml.getBytes(StandardCharsets.UTF_8)))
                .relayState(relayState)
                .id(authnRequest.getID())
                .build();
    }

    private static String path(HttpServletRequest request) {
        String path = request.getRequestURI();
        String context = request.getContextPath();
        return context != null && !context.isEmpty() && path.startsWith(context)
                ? path.substring(context.length())
                : path;
    }

    /** What the customizer sees, as in Spring's {@code AuthnRequestContext}. */
    public static final class AuthnRequestContext {
        private final HttpServletRequest request;
        private final RelyingPartyRegistration registration;
        private final AuthnRequest authnRequest;

        AuthnRequestContext(
                HttpServletRequest request,
                RelyingPartyRegistration registration,
                AuthnRequest authnRequest) {
            this.request = request;
            this.registration = registration;
            this.authnRequest = authnRequest;
        }

        public HttpServletRequest getRequest() {
            return request;
        }

        public RelyingPartyRegistration getRelyingPartyRegistration() {
            return registration;
        }

        public AuthnRequest getAuthnRequest() {
            return authnRequest;
        }
    }
}
