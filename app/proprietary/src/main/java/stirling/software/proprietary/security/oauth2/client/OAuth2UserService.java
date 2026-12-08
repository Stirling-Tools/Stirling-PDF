package stirling.software.proprietary.security.oauth2.client;

import stirling.software.common.security.OAuth2AuthenticationException;
import stirling.software.common.security.OAuth2User;

/** Loads the end user after a successful token exchange. */
@FunctionalInterface
public interface OAuth2UserService<R extends OAuth2UserRequest, U extends OAuth2User> {

    U loadUser(R userRequest) throws OAuth2AuthenticationException;
}
