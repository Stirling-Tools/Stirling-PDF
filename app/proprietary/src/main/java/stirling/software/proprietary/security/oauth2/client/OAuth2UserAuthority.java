package stirling.software.proprietary.security.oauth2.client;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

import stirling.software.common.security.GrantedAuthority;

/** The {@code OAUTH2_USER} authority carrying the provider's user attributes. */
public class OAuth2UserAuthority implements GrantedAuthority {

    private final String authority;
    private final Map<String, Object> attributes;
    private final String userNameAttributeName;

    public OAuth2UserAuthority(Map<String, Object> attributes) {
        this("OAUTH2_USER", attributes, null);
    }

    public OAuth2UserAuthority(Map<String, Object> attributes, String userNameAttributeName) {
        this("OAUTH2_USER", attributes, userNameAttributeName);
    }

    public OAuth2UserAuthority(
            String authority, Map<String, Object> attributes, String userNameAttributeName) {
        if (authority == null || authority.isEmpty()) {
            throw new IllegalArgumentException("authority cannot be empty");
        }
        if (attributes == null || attributes.isEmpty()) {
            throw new IllegalArgumentException("attributes cannot be empty");
        }
        this.authority = authority;
        this.attributes = Collections.unmodifiableMap(new LinkedHashMap<>(attributes));
        this.userNameAttributeName = userNameAttributeName;
    }

    @Override
    public String getAuthority() {
        return authority;
    }

    public Map<String, Object> getAttributes() {
        return attributes;
    }

    public String getUserNameAttributeName() {
        return userNameAttributeName;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) {
            return true;
        }
        if (o == null || getClass() != o.getClass()) {
            return false;
        }
        OAuth2UserAuthority that = (OAuth2UserAuthority) o;
        return authority.equals(that.authority)
                && Objects.equals(userNameAttributeName, that.userNameAttributeName)
                && attributes.equals(that.attributes);
    }

    @Override
    public int hashCode() {
        return Objects.hash(authority, attributes, userNameAttributeName);
    }

    @Override
    public String toString() {
        return authority;
    }
}
