package stirling.software.proprietary.security.service;

import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

import org.springframework.security.authentication.LockedException;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.OidcUserInfo;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.util.StringUtils;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.enumeration.UsernameAttribute;
import stirling.software.proprietary.security.model.User;

@Slf4j
public class CustomOAuth2UserService implements OAuth2UserService<OidcUserRequest, OidcUser> {

    // Refusal codes double as the errorOAuth value shown on the login page
    private static final String INVALID_USERNAME = "invalidUsername";
    private static final String LOCAL_ACCOUNT = "userAlreadyExistsWeb";

    private final OidcUserService delegate = new OidcUserService();

    private final UserService userService;

    private final LoginAttemptService loginAttemptService;

    private final ApplicationProperties.Security.OAUTH2 oauth2Properties;

    public CustomOAuth2UserService(
            ApplicationProperties.Security.OAUTH2 oauth2Properties,
            UserService userService,
            LoginAttemptService loginAttemptService) {
        this.oauth2Properties = oauth2Properties;
        this.userService = userService;
        this.loginAttemptService = loginAttemptService;
        delegate.setRetrieveUserInfo(this::shouldRetrieveUserInfo);
    }

    /**
     * Skips /userinfo when the ID token already holds both the registration's username claim and
     * the application's {@code useAsUsername} claim. Spring validates the registration claim
     * against the /userinfo response alone, and AD FS returns only {@code sub} there; the two
     * claims can differ, as with a Keycloak client keyed on {@code preferred_username}.
     */
    boolean shouldRetrieveUserInfo(OidcUserRequest userRequest) {
        ClientRegistration registration = userRequest.getClientRegistration();
        ClientRegistration.ProviderDetails.UserInfoEndpoint userInfoEndpoint =
                registration.getProviderDetails().getUserInfoEndpoint();
        if (!StringUtils.hasLength(userInfoEndpoint.getUri())
                || !AuthorizationGrantType.AUTHORIZATION_CODE.equals(
                        registration.getAuthorizationGrantType())) {
            return false;
        }
        OidcIdToken idToken = userRequest.getIdToken();
        return !hasClaim(idToken, userInfoEndpoint.getUserNameAttributeName())
                || !hasClaim(idToken, applicationUsernameClaim());
    }

    private String applicationUsernameClaim() {
        String configured = oauth2Properties.getUseAsUsername();
        if (!StringUtils.hasText(configured)) {
            return null;
        }
        try {
            return UsernameAttribute.valueOf(configured.toUpperCase(Locale.ROOT)).getName();
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static boolean hasClaim(OidcIdToken idToken, String claim) {
        return idToken != null && StringUtils.hasText(claim) && idToken.hasClaim(claim);
    }

    @Override
    public OidcUser loadUser(OidcUserRequest userRequest) throws OAuth2AuthenticationException {
        String registrationId = userRequest.getClientRegistration().getRegistrationId();
        boolean debugLogging = Boolean.TRUE.equals(oauth2Properties.getDebugLogging());
        // Resolved inside the try so a bad/null useAsUsername (IllegalArgumentException from
        // valueOf, or NPE on toUpperCase) is caught and wrapped as OAuth2AuthenticationException
        // by the existing handlers below, matching the pre-debugLogging behaviour.
        String usernameAttributeKey = null;

        try {
            usernameAttributeKey =
                    UsernameAttribute.valueOf(oauth2Properties.getUseAsUsername().toUpperCase())
                            .getName();
            OidcUser user = delegate.loadUser(userRequest);

            if (debugLogging) {
                logClaimDump(
                        "OAuth2/OIDC login claims received",
                        registrationId,
                        usernameAttributeKey,
                        user.getIdToken(),
                        user.getUserInfo(),
                        user.getAttributes(),
                        false);
            }

            // Extract SSO provider information
            String ssoProviderId = user.getSubject(); // Standard OIDC 'sub' claim
            Object usernameClaim = user.getAttributes().get(usernameAttributeKey);
            if (usernameClaim == null) {
                throw missingUsernameClaim(usernameAttributeKey);
            }
            // Blank or non-string claims otherwise surface as a 500 or a ClassCastException
            if (!(usernameClaim instanceof String username) || username.isBlank()) {
                log.warn(
                        "OAuth2 claim '{}' is empty or not a string, cannot use it as a username",
                        usernameAttributeKey);
                throw new IllegalArgumentException(INVALID_USERNAME);
            }

            log.debug(
                    "OAuth2 login - Provider: {}, ProviderId: {}, Username: {}",
                    registrationId,
                    ssoProviderId,
                    username);

            Optional<User> internalUser = userService.findByUsernameIgnoreCase(username);

            if (internalUser.isPresent()) {
                String internalUsername = internalUser.get().getUsername();
                if (loginAttemptService.isBlocked(internalUsername)) {
                    throw new LockedException(
                            "The account "
                                    + internalUsername
                                    + " has been locked due to too many failed login attempts.");
                }
                // Local-password accounts must never sign in through SSO
                if (userService.hasPassword(internalUsername)
                        && !userService.isSsoAuthenticationTypeByUsername(internalUsername)) {
                    throw new IllegalArgumentException(LOCAL_ACCOUNT);
                }
            }

            // Return a new OidcUser with adjusted attributes
            return new DefaultOidcUser(
                    user.getAuthorities(),
                    userRequest.getIdToken(),
                    user.getUserInfo(),
                    usernameAttributeKey);
        } catch (IllegalArgumentException e) {
            log.error("Error loading OIDC user: {}", e.getMessage());
            // Only emit the claim dump if we successfully resolved usernameAttributeKey. A null
            // value here means UsernameAttribute.valueOf rejected the configured useAsUsername
            // before delegate.loadUser ran — that error message is self-explanatory and a claim
            // dump would have no resolved-key to compare against.
            if (debugLogging && usernameAttributeKey != null) {
                // The DefaultOidcUser constructor (or our own checks) rejected the chosen
                // username attribute. Dump the claims we DID receive so the operator can pick
                // a different value for security.oauth2.useAsUsername.
                logClaimDump(
                        "OAuth2/OIDC login FAILED - dumping received claims",
                        registrationId,
                        usernameAttributeKey,
                        userRequest.getIdToken(),
                        null,
                        userRequest.getIdToken() == null
                                ? Collections.emptyMap()
                                : userRequest.getIdToken().getClaims(),
                        true);
            }
            // Spring's own user builder throws this when the configured claim is absent.
            if (usernameAttributeKey != null
                    && !INVALID_USERNAME.equals(e.getMessage())
                    && !LOCAL_ACCOUNT.equals(e.getMessage())
                    && (userRequest.getIdToken() == null
                            || userRequest.getIdToken().getClaim(usernameAttributeKey) == null)) {
                throw missingUsernameClaim(usernameAttributeKey);
            }
            throw new OAuth2AuthenticationException(new OAuth2Error(e.getMessage()), e);
        } catch (LockedException e) {
            throw new OAuth2AuthenticationException(new OAuth2Error("locked"), e.getMessage(), e);
        } catch (Exception e) {
            log.error("Error loading OIDC user", e);
            if (debugLogging && usernameAttributeKey != null && userRequest.getIdToken() != null) {
                logClaimDump(
                        "OAuth2/OIDC login FAILED (unexpected error) - dumping ID token claims",
                        registrationId,
                        usernameAttributeKey,
                        userRequest.getIdToken(),
                        null,
                        userRequest.getIdToken().getClaims(),
                        true);
            }
            if (e instanceof OAuth2AuthenticationException providerError) {
                throw providerError;
            }
            throw new OAuth2AuthenticationException("Unexpected error during authentication");
        }
    }

    private static OAuth2AuthenticationException missingUsernameClaim(String claim) {
        return new OAuth2AuthenticationException(
                new OAuth2Error(
                        "missingUsernameClaim",
                        "The provider sent no '"
                                + claim
                                + "' claim, which security.oauth2.useAsUsername selects",
                        null));
    }

    /**
     * Emits a multi-line diagnostic dump of the claims returned by the OAuth2/OIDC provider. Only
     * invoked when {@code security.oauth2.debugLogging=true}.
     *
     * @param banner short title for the log block
     * @param registrationId Spring client registration id (e.g. "demarest", "keycloak")
     * @param usernameAttributeKey the claim key the application is configured to use as username
     * @param idToken the decoded ID token, may be null on unexpected failures
     * @param userInfo the decoded UserInfo response, may be null if the provider returned none
     * @param mergedAttributes the merged attribute map Spring uses for {@code getAttribute()}
     * @param failure true if logging in the error path (uses ERROR level), false for INFO
     */
    private void logClaimDump(
            String banner,
            String registrationId,
            String usernameAttributeKey,
            OidcIdToken idToken,
            OidcUserInfo userInfo,
            Map<String, Object> mergedAttributes,
            boolean failure) {
        StringBuilder sb = new StringBuilder();
        sb.append("\n========== [OAUTH2 DEBUG] ").append(banner).append(" ==========\n");
        sb.append("Provider registrationId : ").append(registrationId).append('\n');
        sb.append("Configured useAsUsername: ")
                .append(oauth2Properties.getUseAsUsername())
                .append(" (looks up claim key '")
                .append(usernameAttributeKey)
                .append("')\n");

        if (idToken != null) {
            Map<String, Object> idClaims = idToken.getClaims();
            sb.append("\n-- ID token claims (")
                    .append(idClaims == null ? 0 : idClaims.size())
                    .append(") --\n");
            appendClaims(sb, idClaims);
            sb.append("ID token issued at : ").append(idToken.getIssuedAt()).append('\n');
            sb.append("ID token expires at: ").append(idToken.getExpiresAt()).append('\n');
        } else {
            sb.append("\n-- ID token: <null> --\n");
        }

        if (userInfo != null && userInfo.getClaims() != null) {
            sb.append("\n-- UserInfo endpoint claims (")
                    .append(userInfo.getClaims().size())
                    .append(") --\n");
            appendClaims(sb, userInfo.getClaims());
        } else {
            sb.append("\n-- UserInfo endpoint claims: none returned --\n");
        }

        if (mergedAttributes != null) {
            sb.append("\n-- Merged attribute keys available to useAsUsername: ")
                    .append(new TreeSet<>(mergedAttributes.keySet()))
                    .append("\n");
            Object resolved = mergedAttributes.get(usernameAttributeKey);
            sb.append("-- Value at '")
                    .append(usernameAttributeKey)
                    .append("' : ")
                    .append(resolved == null ? "<NULL — this is why login fails>" : resolved)
                    .append('\n');

            if (resolved == null) {
                Set<String> hints = suggestUsernameClaims(mergedAttributes.keySet());
                if (!hints.isEmpty()) {
                    sb.append(
                                    "-- Hint: the following claim(s) are present and map to a"
                                            + " known UsernameAttribute value — try setting"
                                            + " security.oauth2.useAsUsername to one of: ")
                            .append(hints)
                            .append('\n');
                }
            }
        }

        sb.append(
                """

                WARNING: this block contains PII. Set security.oauth2.debugLogging=false once\
                 troubleshooting is complete.
                """);
        sb.append("========== [/OAUTH2 DEBUG] ==========");

        if (failure) {
            log.error(sb.toString());
        } else {
            log.info(sb.toString());
        }
    }

    private static void appendClaims(StringBuilder sb, Map<String, Object> claims) {
        if (claims == null || claims.isEmpty()) {
            sb.append("  (no claims)\n");
            return;
        }
        // Sort for stable, scannable output
        new TreeSet<>(claims.keySet())
                .forEach(
                        key -> {
                            Object value = claims.get(key);
                            sb.append("  ").append(key).append(" = ").append(value).append('\n');
                        });
    }

    /**
     * Returns the intersection of the claim keys the provider actually returned and the keys that
     * {@link UsernameAttribute} accepts — i.e. valid values the operator could put in {@code
     * security.oauth2.useAsUsername} to make this login work.
     */
    private static Set<String> suggestUsernameClaims(Set<String> availableClaimKeys) {
        Set<String> supported = new TreeSet<>();
        for (UsernameAttribute attr : UsernameAttribute.values()) {
            if (availableClaimKeys.contains(attr.getName())) {
                supported.add(attr.getName());
            }
        }
        return supported;
    }
}
