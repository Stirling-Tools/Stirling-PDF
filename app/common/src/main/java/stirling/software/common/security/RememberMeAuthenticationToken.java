package stirling.software.common.security;

import java.util.Collection;

public class RememberMeAuthenticationToken extends AbstractAuthenticationToken {

    private final Object principal;
    private final int keyHash;

    public RememberMeAuthenticationToken(
            String key, Object principal, Collection<? extends GrantedAuthority> authorities) {
        super(authorities);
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
