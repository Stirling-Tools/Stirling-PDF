package stirling.software.common.security;

import java.util.Collection;
import java.util.Map;

/** A user authenticated by an OAuth 2.0 / OIDC provider. */
public interface OAuth2User extends AuthenticatedPrincipal {

    Map<String, Object> getAttributes();

    Collection<? extends GrantedAuthority> getAuthorities();

    @SuppressWarnings("unchecked")
    default <A> A getAttribute(String name) {
        return (A) getAttributes().get(name);
    }
}
