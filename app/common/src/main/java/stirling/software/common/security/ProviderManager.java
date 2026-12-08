package stirling.software.common.security;

import java.util.List;

/** Tries each provider that supports the token, as Spring's {@code ProviderManager}. */
public class ProviderManager implements AuthenticationManager {

    private final List<AuthenticationProvider> providers;

    public ProviderManager(AuthenticationProvider... providers) {
        this(List.of(providers));
    }

    public ProviderManager(List<AuthenticationProvider> providers) {
        this.providers = List.copyOf(providers);
    }

    @Override
    public Authentication authenticate(Authentication authentication) {
        AuthenticationException last = null;
        for (AuthenticationProvider provider : providers) {
            if (!provider.supports(authentication.getClass())) {
                continue;
            }
            try {
                Authentication result = provider.authenticate(authentication);
                if (result != null) {
                    if (result instanceof AbstractAuthenticationToken token) {
                        token.eraseCredentials();
                    }
                    return result;
                }
            } catch (AccountStatusException | InternalAuthenticationServiceException e) {
                throw e;
            } catch (AuthenticationException e) {
                last = e;
            }
        }
        if (last != null) {
            throw last;
        }
        throw new ProviderNotFoundException(
                "No AuthenticationProvider found for " + authentication.getClass().getName());
    }
}
