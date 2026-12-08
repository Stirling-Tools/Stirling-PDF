package stirling.software.common.security.oauth2;

import java.util.Collection;
import java.util.function.Function;

import stirling.software.common.security.AbstractAuthenticationToken;
import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.JwtAuthenticationToken;

/** Spring's {@code JwtAuthenticationConverter}: authorities from the converter, name from sub. */
public final class JwtAuthenticationConverter
        implements Function<Jwt, AbstractAuthenticationToken> {

    private Function<Jwt, Collection<GrantedAuthority>> authoritiesConverter =
            new JwtGrantedAuthoritiesConverter();
    private String principalClaimName = "sub";

    public void setJwtGrantedAuthoritiesConverter(
            Function<Jwt, Collection<GrantedAuthority>> authoritiesConverter) {
        this.authoritiesConverter = authoritiesConverter;
    }

    public void setPrincipalClaimName(String principalClaimName) {
        this.principalClaimName = principalClaimName;
    }

    @Override
    public AbstractAuthenticationToken apply(Jwt jwt) {
        return new JwtAuthenticationToken(
                jwt, authoritiesConverter.apply(jwt), jwt.getClaimAsString(principalClaimName));
    }
}
