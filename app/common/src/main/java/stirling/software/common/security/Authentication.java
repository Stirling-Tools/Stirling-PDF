package stirling.software.common.security;

import java.io.Serializable;
import java.security.Principal;
import java.util.Collection;

/** The principal of a request or job once it has (or has not yet) been authenticated. */
public interface Authentication extends Principal, Serializable {

    Collection<? extends GrantedAuthority> getAuthorities();

    Object getCredentials();

    Object getDetails();

    Object getPrincipal();

    boolean isAuthenticated();

    void setAuthenticated(boolean authenticated);
}
