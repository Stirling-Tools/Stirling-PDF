package stirling.software.proprietary.security.oauth2.client;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;

import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2Error;
import stirling.software.common.security.SimpleGrantedAuthority;

/**
 * Spring's OIDC user service: optional UserInfo fetch, sub check, then a {@link DefaultOidcUser}.
 */
public class OidcUserService implements OAuth2UserService<OidcUserRequest, OidcUser> {

    private static final String INVALID_USER_INFO_RESPONSE = "invalid_user_info_response";

    private final DefaultOAuth2UserService oauth2UserService = new DefaultOAuth2UserService();
    private Predicate<OidcUserRequest> retrieveUserInfo = OidcUserService::defaultRetrieveUserInfo;

    public void setRetrieveUserInfo(Predicate<OidcUserRequest> retrieveUserInfo) {
        this.retrieveUserInfo = retrieveUserInfo;
    }

    @Override
    public OidcUser loadUser(OidcUserRequest userRequest) throws OAuth2AuthenticationException {
        OidcUserInfo userInfo = null;
        if (retrieveUserInfo.test(userRequest)) {
            // Spring loads a DefaultOAuth2User first, which rejects a missing name attribute.
            Map<String, Object> claims =
                    convertClaims(oauth2UserService.loadUser(userRequest).getAttributes());
            userInfo = new OidcUserInfo(claims);
            if (userInfo.getSubject() == null) {
                throw new OAuth2AuthenticationException(
                        new OAuth2Error(INVALID_USER_INFO_RESPONSE));
            }
            if (!userInfo.getSubject().equals(userRequest.getIdToken().getSubject())) {
                throw new OAuth2AuthenticationException(
                        new OAuth2Error(INVALID_USER_INFO_RESPONSE));
            }
        }
        String userNameAttributeName =
                userRequest
                        .getClientRegistration()
                        .getProviderDetails()
                        .getUserInfoEndpoint()
                        .getUserNameAttributeName();
        Set<GrantedAuthority> authorities = new LinkedHashSet<>();
        boolean hasName = userNameAttributeName != null && !userNameAttributeName.isEmpty();
        String nameKey = hasName ? userNameAttributeName : "sub";
        authorities.add(
                new OidcUserAuthority("OIDC_USER", userRequest.getIdToken(), userInfo, nameKey));
        for (String scope : userRequest.getAccessToken().getScopes()) {
            authorities.add(new SimpleGrantedAuthority("SCOPE_" + scope));
        }
        return new DefaultOidcUser(authorities, userRequest.getIdToken(), userInfo, nameKey);
    }

    // Spring's default: UserInfo URI set, authorization code grant, and a profile-type scope.
    static boolean defaultRetrieveUserInfo(OidcUserRequest userRequest) {
        ClientRegistration registration = userRequest.getClientRegistration();
        String uri = registration.getProviderDetails().getUserInfoEndpoint().getUri();
        if (uri == null
                || uri.isEmpty()
                || !AuthorizationGrantType.AUTHORIZATION_CODE.equals(
                        registration.getAuthorizationGrantType())) {
            return false;
        }
        Set<String> granted = userRequest.getAccessToken().getScopes();
        Set<String> profile = Set.of("profile", "email", "address", "phone");
        return granted.isEmpty() || granted.stream().anyMatch(profile::contains);
    }

    // Spring's claim converters for the standard boolean and timestamp claims.
    private static Map<String, Object> convertClaims(Map<String, Object> claims) {
        Map<String, Object> converted = new LinkedHashMap<>(claims);
        for (String key : new String[] {"email_verified", "phone_number_verified"}) {
            Object value = converted.get(key);
            if (value != null && !(value instanceof Boolean)) {
                converted.put(key, Boolean.valueOf(value.toString()));
            }
        }
        Object updatedAt = converted.get("updated_at");
        if (updatedAt instanceof Number n) {
            converted.put("updated_at", Instant.ofEpochSecond(n.longValue()));
        }
        return converted;
    }
}
