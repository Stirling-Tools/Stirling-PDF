package stirling.software.common.security.web;

import stirling.software.common.security.AccountExpiredException;
import stirling.software.common.security.Authentication;
import stirling.software.common.security.AuthenticationProvider;
import stirling.software.common.security.BadCredentialsException;
import stirling.software.common.security.CredentialsExpiredException;
import stirling.software.common.security.DisabledException;
import stirling.software.common.security.InternalAuthenticationServiceException;
import stirling.software.common.security.LockedException;
import stirling.software.common.security.PasswordEncoder;
import stirling.software.common.security.UserDetails;
import stirling.software.common.security.UserDetailsService;
import stirling.software.common.security.UsernameNotFoundException;
import stirling.software.common.security.UsernamePasswordAuthenticationToken;

/** Username/password check against a {@link UserDetailsService}, as Spring's provider. */
public class DaoAuthenticationProvider implements AuthenticationProvider {

    private static final String USER_NOT_FOUND_PASSWORD = "userNotFoundPassword";

    private final UserDetailsService userDetailsService;
    private final PasswordEncoder passwordEncoder;
    private volatile String userNotFoundEncodedPassword;

    public DaoAuthenticationProvider(
            UserDetailsService userDetailsService, PasswordEncoder passwordEncoder) {
        this.userDetailsService = userDetailsService;
        this.passwordEncoder = passwordEncoder;
    }

    @Override
    public boolean supports(Class<?> authentication) {
        return UsernamePasswordAuthenticationToken.class.isAssignableFrom(authentication);
    }

    @Override
    public Authentication authenticate(Authentication authentication) {
        String username = authentication.getName();
        UserDetails user;
        try {
            user = userDetailsService.loadUserByUsername(username);
        } catch (UsernameNotFoundException e) {
            mitigateAgainstTimingAttack(authentication);
            throw new BadCredentialsException("Bad credentials");
        } catch (InternalAuthenticationServiceException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new InternalAuthenticationServiceException(e.getMessage(), e);
        }
        if (user == null) {
            throw new InternalAuthenticationServiceException(
                    "UserDetailsService returned null, which is an interface contract violation");
        }
        if (!user.isAccountNonLocked()) {
            throw new LockedException("User account is locked");
        }
        if (!user.isEnabled()) {
            throw new DisabledException("User is disabled");
        }
        if (!user.isAccountNonExpired()) {
            throw new AccountExpiredException("User account has expired");
        }
        Object credentials = authentication.getCredentials();
        if (credentials == null
                || !passwordEncoder.matches(credentials.toString(), user.getPassword())) {
            throw new BadCredentialsException("Bad credentials");
        }
        if (!user.isCredentialsNonExpired()) {
            throw new CredentialsExpiredException("User credentials have expired");
        }
        UsernamePasswordAuthenticationToken result =
                UsernamePasswordAuthenticationToken.authenticated(
                        user, credentials, user.getAuthorities());
        result.setDetails(authentication.getDetails());
        return result;
    }

    private void mitigateAgainstTimingAttack(Authentication authentication) {
        if (authentication.getCredentials() != null) {
            String encoded = userNotFoundEncodedPassword;
            if (encoded == null) {
                encoded = passwordEncoder.encode(USER_NOT_FOUND_PASSWORD);
                userNotFoundEncodedPassword = encoded;
            }
            passwordEncoder.matches(authentication.getCredentials().toString(), encoded);
        }
    }
}
