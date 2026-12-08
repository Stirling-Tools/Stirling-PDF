package stirling.software.common.security;

public class AuthenticationTrustResolverImpl implements AuthenticationTrustResolver {

    @Override
    public boolean isAnonymous(Authentication authentication) {
        return authentication instanceof AnonymousAuthenticationToken;
    }

    @Override
    public boolean isRememberMe(Authentication authentication) {
        return authentication instanceof RememberMeAuthenticationToken;
    }
}
