package stirling.software.common.security;

import java.util.Objects;

/** Default {@link SecurityContext}; keeps the Quarkus identity in step when it changes. */
public class SecurityContextImpl implements SecurityContext {

    private Authentication authentication;

    public SecurityContextImpl() {}

    public SecurityContextImpl(Authentication authentication) {
        this.authentication = authentication;
    }

    @Override
    public Authentication getAuthentication() {
        return authentication;
    }

    @Override
    public void setAuthentication(Authentication authentication) {
        this.authentication = authentication;
        if (SecurityContextHolder.getContextOrNull() == this) {
            QuarkusIdentityBridge.sync(authentication);
        }
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof SecurityContextImpl other
                && Objects.equals(authentication, other.authentication);
    }

    @Override
    public int hashCode() {
        return Objects.hashCode(authentication);
    }

    @Override
    public String toString() {
        return "SecurityContextImpl [Authentication=" + authentication + "]";
    }
}
