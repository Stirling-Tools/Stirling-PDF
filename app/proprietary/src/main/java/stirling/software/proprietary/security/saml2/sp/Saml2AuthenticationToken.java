package stirling.software.proprietary.security.saml2.sp;

import java.util.List;

import stirling.software.common.security.AbstractAuthenticationToken;

/** An unauthenticated SAML response waiting to be validated. */
public class Saml2AuthenticationToken extends AbstractAuthenticationToken {

    private final RelyingPartyRegistration registration;
    private final String saml2Response;
    private final Saml2PostAuthenticationRequest authenticationRequest;

    public Saml2AuthenticationToken(
            RelyingPartyRegistration registration,
            String saml2Response,
            Saml2PostAuthenticationRequest authenticationRequest) {
        super(List.of());
        this.registration = registration;
        this.saml2Response = saml2Response;
        this.authenticationRequest = authenticationRequest;
        setAuthenticated(false);
    }

    public RelyingPartyRegistration getRelyingPartyRegistration() {
        return registration;
    }

    public String getSaml2Response() {
        return saml2Response;
    }

    public Saml2PostAuthenticationRequest getAuthenticationRequest() {
        return authenticationRequest;
    }

    @Override
    public Object getPrincipal() {
        return null;
    }

    @Override
    public Object getCredentials() {
        return saml2Response;
    }
}
