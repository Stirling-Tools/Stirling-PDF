package stirling.software.common.security;

import java.util.Collection;
import java.util.Map;

/** Authentication backed by a bearer {@link Jwt}. */
public class JwtAuthenticationToken extends AbstractAuthenticationToken {

    private final Jwt token;
    private final String name;

    public JwtAuthenticationToken(Jwt jwt) {
        this(jwt, null, null);
    }

    public JwtAuthenticationToken(Jwt jwt, Collection<? extends GrantedAuthority> authorities) {
        this(jwt, authorities, null);
    }

    public JwtAuthenticationToken(
            Jwt jwt, Collection<? extends GrantedAuthority> authorities, String name) {
        super(authorities);
        this.token = jwt;
        this.name = name != null ? name : jwt.getSubject();
        setAuthenticated(authorities != null);
    }

    public Jwt getToken() {
        return token;
    }

    public Map<String, Object> getTokenAttributes() {
        return token.getClaims();
    }

    @Override
    public Object getCredentials() {
        return token;
    }

    @Override
    public Object getPrincipal() {
        return token;
    }

    @Override
    public String getName() {
        return name;
    }
}
