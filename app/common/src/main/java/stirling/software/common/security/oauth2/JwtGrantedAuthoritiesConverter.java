package stirling.software.common.security.oauth2;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.function.Function;

import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.Jwt;
import stirling.software.common.security.SimpleGrantedAuthority;

/** Spring's scope-to-authority mapping: {@code scope} then {@code scp}, prefixed {@code SCOPE_}. */
public final class JwtGrantedAuthoritiesConverter
        implements Function<Jwt, Collection<GrantedAuthority>> {

    private static final List<String> WELL_KNOWN_CLAIMS = List.of("scope", "scp");

    private String authorityPrefix = "SCOPE_";
    private String authoritiesClaimDelimiter = " ";
    private String authoritiesClaimName;

    public void setAuthorityPrefix(String authorityPrefix) {
        this.authorityPrefix = authorityPrefix;
    }

    public void setAuthoritiesClaimDelimiter(String delimiter) {
        this.authoritiesClaimDelimiter = delimiter;
    }

    public void setAuthoritiesClaimName(String authoritiesClaimName) {
        this.authoritiesClaimName = authoritiesClaimName;
    }

    @Override
    public Collection<GrantedAuthority> apply(Jwt jwt) {
        List<GrantedAuthority> out = new ArrayList<>();
        for (String authority : authorities(jwt)) {
            out.add(new SimpleGrantedAuthority(authorityPrefix + authority));
        }
        return out;
    }

    public Collection<GrantedAuthority> convert(Jwt jwt) {
        return apply(jwt);
    }

    private Collection<String> authorities(Jwt jwt) {
        String claim = authoritiesClaimName;
        if (claim == null) {
            claim =
                    WELL_KNOWN_CLAIMS.stream()
                            .filter(c -> hasText(jwt.getClaims().get(c)))
                            .findFirst()
                            .orElse(null);
        }
        if (claim == null) {
            return List.of();
        }
        Object value = jwt.getClaims().get(claim);
        if (value instanceof String s) {
            if (s.isBlank()) {
                return List.of();
            }
            return List.of(s.split(java.util.regex.Pattern.quote(authoritiesClaimDelimiter)));
        }
        if (value instanceof Collection<?> c) {
            return c.stream().map(String::valueOf).toList();
        }
        return List.of();
    }

    private static boolean hasText(Object value) {
        if (value instanceof String s) {
            return !s.isBlank();
        }
        return value instanceof Collection<?> c ? !c.isEmpty() : value != null;
    }
}
