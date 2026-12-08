package stirling.software.common.security;

import java.util.Collection;

/** Marks a request that carries no credentials. */
public class AnonymousAuthenticationToken extends AbstractAuthenticationToken {

    private final Object principal;
    private final int keyHash;

    public AnonymousAuthenticationToken(
            String key, Object principal, Collection<? extends GrantedAuthority> authorities) {
        super(authorities);
        if (key == null || key.isEmpty() || principal == null || "".equals(principal)) {
            throw new IllegalArgumentException("key and principal are required");
        }
        this.keyHash = key.hashCode();
        this.principal = principal;
        setAuthenticated(true);
    }

    public int getKeyHash() {
        return keyHash;
    }

    @Override
    public Object getCredentials() {
        return "";
    }

    @Override
    public Object getPrincipal() {
        return principal;
    }
}
