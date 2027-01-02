package stirling.software.proprietary.security.service;

import java.util.Locale;

import org.springframework.security.authentication.LockedException;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

import lombok.RequiredArgsConstructor;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.proprietary.security.database.repository.UserRepository;
import stirling.software.proprietary.security.model.AuthenticationType;
import stirling.software.proprietary.security.model.User;
import stirling.software.proprietary.security.util.UsernameRules;

@Service
@RequiredArgsConstructor
public class CustomUserDetailsService implements UserDetailsService {

    private final UserRepository userRepository;

    private final LoginAttemptService loginAttemptService;

    private final ApplicationProperties.Security securityProperties;

    @Override
    public UserDetails loadUserByUsername(String username) throws UsernameNotFoundException {
        // A name pasted from a clipboard or a PDF can arrive decomposed; both spellings are the
        // same account, so look it up by the stored (NFC) form.
        final String lookupName = UsernameRules.normalize(username);
        User user =
                userRepository
                        .findByUsernameNatural(lookupName)
                        .orElseThrow(
                                () ->
                                        new UsernameNotFoundException(
                                                "No user found with username: " + lookupName));

        if (loginAttemptService.isBlocked(lookupName)) {
            throw new LockedException(
                    "Your account has been locked due to too many failed login attempts.");
        }

        // Pre-1.3.0 users have no authenticationType. Back-fill it once rather than deriving it
        // per read: MFA and SSO detection read the stored value, so a derived one leaves them
        // broken for these users. A password means web auth; its absence means SSO.
        String authTypeStr = user.getAuthenticationType();
        if (authTypeStr == null || authTypeStr.isEmpty()) {
            AuthenticationType detectedType =
                    user.hasPassword() ? AuthenticationType.WEB : determinePreferredSSOType();
            user.setAuthenticationType(detectedType);
            userRepository.save(user);
            authTypeStr = detectedType.name();
        }

        AuthenticationType userAuthenticationType =
                AuthenticationType.valueOf(authTypeStr.toUpperCase(Locale.ROOT));
        if (!user.hasPassword() && userAuthenticationType == AuthenticationType.WEB) {
            throw new IllegalArgumentException("Password must not be null");
        }

        return user;
    }

    /**
     * Determines the preferred SSO authentication type based on what's enabled in the application
     * configuration.
     *
     * @return The preferred AuthenticationType for SSO users
     */
    private AuthenticationType determinePreferredSSOType() {
        // Check what SSO types are enabled and prefer in order: OAUTH2 > SAML2 > fallback to OAUTH2
        boolean oauth2Enabled =
                securityProperties.getOauth2() != null
                        && securityProperties.getOauth2().getEnabled();
        boolean saml2Enabled =
                securityProperties.getSaml2() != null && securityProperties.getSaml2().getEnabled();

        if (oauth2Enabled) {
            return AuthenticationType.OAUTH2;
        } else if (saml2Enabled) {
            return AuthenticationType.SAML2;
        } else {
            // Fallback to OAUTH2 (better than deprecated SSO)
            return AuthenticationType.OAUTH2;
        }
    }
}
