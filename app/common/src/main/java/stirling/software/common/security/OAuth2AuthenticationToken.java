package stirling.software.common.security;

import java.util.Collection;

/** Authentication produced by an OAuth 2.0 / OIDC login. */
public class OAuth2AuthenticationToken extends AbstractAuthenticationToken {

    private final OAuth2User principal;
    private final String authorizedClientRegistrationId;

    public OAuth2AuthenticationToken(
            OAuth2User principal,
            Collection<? extends GrantedAuthority> authorities,
            String authorizedClientRegistrationId) {
        super(authorities);
        this.principal = principal;
        this.authorizedClientRegistrationId = authorizedClientRegistrationId;
        setAuthenticated(true);
    }

    @Override
    public OAuth2User getPrincipal() {
        return principal;
    }

    @Override
    public Object getCredentials() {
        return "";
    }

    public String getAuthorizedClientRegistrationId() {
        return authorizedClientRegistrationId;
    }
}
