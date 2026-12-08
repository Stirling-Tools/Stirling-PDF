package stirling.software.proprietary.security.saml2.sp;

import java.util.Collection;

import stirling.software.common.security.AbstractAuthenticationToken;
import stirling.software.common.security.AuthenticatedPrincipal;
import stirling.software.common.security.GrantedAuthority;

/** A completed SAML 2.0 login: the principal and the raw response. */
public class Saml2Authentication extends AbstractAuthenticationToken {

    private final Object principal;
    private final String saml2Response;

    public Saml2Authentication(
            AuthenticatedPrincipal principal,
            String saml2Response,
            Collection<? extends GrantedAuthority> authorities) {
        super(authorities);
        if (principal == null) {
            throw new IllegalArgumentException("principal cannot be null");
        }
        if (saml2Response == null || saml2Response.isEmpty()) {
            throw new IllegalArgumentException("saml2Response cannot be null");
        }
        this.principal = principal;
        this.saml2Response = saml2Response;
        setAuthenticated(true);
    }

    @Override
    public Object getPrincipal() {
        return principal;
    }

    public String getSaml2Response() {
        return saml2Response;
    }

    @Override
    public Object getCredentials() {
        return saml2Response;
    }
}
