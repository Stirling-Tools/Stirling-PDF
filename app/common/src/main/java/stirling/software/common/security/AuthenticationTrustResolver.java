package stirling.software.common.security;

public interface AuthenticationTrustResolver {

    boolean isAnonymous(Authentication authentication);

    boolean isRememberMe(Authentication authentication);

    default boolean isFullyAuthenticated(Authentication authentication) {
        return authentication != null
                && !isAnonymous(authentication)
                && !isRememberMe(authentication);
    }

    default boolean isAuthenticated(Authentication authentication) {
        return authentication != null
                && authentication.isAuthenticated()
                && !isAnonymous(authentication);
    }
}
