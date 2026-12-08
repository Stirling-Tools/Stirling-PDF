package stirling.software.common.security;

public interface AuthenticationProvider {

    /** Returns null when this provider cannot decide, so the next one is tried. */
    Authentication authenticate(Authentication authentication) throws AuthenticationException;

    boolean supports(Class<?> authentication);
}
