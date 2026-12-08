package stirling.software.common.security;

import java.util.Collection;

@FunctionalInterface
public interface GrantedAuthoritiesMapper {

    Collection<? extends GrantedAuthority> mapAuthorities(
            Collection<? extends GrantedAuthority> authorities);
}
