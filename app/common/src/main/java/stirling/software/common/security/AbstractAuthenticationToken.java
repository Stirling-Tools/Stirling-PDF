package stirling.software.common.security;

import java.security.Principal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

/** Base {@link Authentication} holding authorities, details and the authenticated flag. */
public abstract class AbstractAuthenticationToken implements Authentication {

    private final List<GrantedAuthority> authorities;
    private Object details;
    private boolean authenticated;

    protected AbstractAuthenticationToken(Collection<? extends GrantedAuthority> authorities) {
        this.authorities =
                authorities == null
                        ? Collections.emptyList()
                        : Collections.unmodifiableList(new ArrayList<>(authorities));
    }

    @Override
    public Collection<GrantedAuthority> getAuthorities() {
        return authorities;
    }

    @Override
    public String getName() {
        Object principal = getPrincipal();
        if (principal instanceof UserDetails userDetails) {
            return userDetails.getUsername();
        }
        if (principal instanceof AuthenticatedPrincipal named) {
            return named.getName();
        }
        if (principal instanceof Principal p) {
            return p.getName();
        }
        return principal == null ? "" : principal.toString();
    }

    @Override
    public boolean isAuthenticated() {
        return authenticated;
    }

    @Override
    public void setAuthenticated(boolean authenticated) {
        this.authenticated = authenticated;
    }

    @Override
    public Object getDetails() {
        return details;
    }

    public void setDetails(Object details) {
        this.details = details;
    }

    public void eraseCredentials() {}

    @Override
    public boolean equals(Object o) {
        if (!(o instanceof AbstractAuthenticationToken other) || getClass() != o.getClass()) {
            return false;
        }
        return authorities.equals(other.authorities)
                && Objects.equals(getPrincipal(), other.getPrincipal())
                && Objects.equals(getCredentials(), other.getCredentials())
                && Objects.equals(details, other.details)
                && authenticated == other.authenticated;
    }

    @Override
    public int hashCode() {
        return Objects.hash(authorities, getPrincipal(), getCredentials(), details, authenticated);
    }

    @Override
    public String toString() {
        return getClass().getSimpleName()
                + " [Principal="
                + getPrincipal()
                + ", Authenticated="
                + authenticated
                + ", Granted Authorities="
                + authorities
                + "]";
    }
}
