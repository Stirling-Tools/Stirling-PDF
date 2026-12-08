package stirling.software.proprietary.security.oauth2.client;

import java.util.Map;

import stirling.software.common.security.OAuth2User;

/** A user authenticated with OpenID Connect. */
public interface OidcUser extends OAuth2User, ClaimAccessor {

    @Override
    Map<String, Object> getClaims();

    OidcUserInfo getUserInfo();

    OidcIdToken getIdToken();

    default String getSubject() {
        return getClaimAsString("sub");
    }

    default String getEmail() {
        return getClaimAsString("email");
    }

    default String getPreferredUsername() {
        return getClaimAsString("preferred_username");
    }
}
