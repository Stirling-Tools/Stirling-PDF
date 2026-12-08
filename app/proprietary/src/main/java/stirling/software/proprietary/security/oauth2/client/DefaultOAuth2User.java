package stirling.software.proprietary.security.oauth2.client;

import java.io.Serializable;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.SortedSet;
import java.util.TreeSet;

import stirling.software.common.security.GrantedAuthority;
import stirling.software.common.security.OAuth2User;

/** An OAuth 2.0 user whose name is read from {@code nameAttributeKey}. */
public class DefaultOAuth2User implements OAuth2User, Serializable {

    private final Collection<? extends GrantedAuthority> authorities;
    private final Map<String, Object> attributes;
    private final String nameAttributeKey;

    public DefaultOAuth2User(
            Collection<? extends GrantedAuthority> authorities,
            Map<String, Object> attributes,
            String nameAttributeKey) {
        if (attributes == null || attributes.isEmpty()) {
            throw new IllegalArgumentException("attributes cannot be empty");
        }
        if (nameAttributeKey == null || nameAttributeKey.isEmpty()) {
            throw new IllegalArgumentException("nameAttributeKey cannot be empty");
        }
        if (attributes.get(nameAttributeKey) == null) {
            throw new IllegalArgumentException(
                    "Missing attribute '" + nameAttributeKey + "' in attributes");
        }
        this.authorities = authorities == null ? Collections.emptySet() : sorted(authorities);
        this.attributes = Collections.unmodifiableMap(new LinkedHashMap<>(attributes));
        this.nameAttributeKey = nameAttributeKey;
    }

    @Override
    public String getName() {
        return getAttribute(nameAttributeKey).toString();
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return authorities;
    }

    @Override
    public Map<String, Object> getAttributes() {
        return attributes;
    }

    private static Collection<GrantedAuthority> sorted(
            Collection<? extends GrantedAuthority> authorities) {
        SortedSet<GrantedAuthority> set =
                new TreeSet<>(
                        Comparator.comparing(
                                GrantedAuthority::getAuthority,
                                Comparator.nullsFirst(Comparator.naturalOrder())));
        set.addAll(authorities);
        return Collections.unmodifiableSortedSet(set);
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) {
            return true;
        }
        if (o == null || getClass() != o.getClass()) {
            return false;
        }
        DefaultOAuth2User that = (DefaultOAuth2User) o;
        return getName().equals(that.getName())
                && authorities.equals(that.authorities)
                && attributes.equals(that.attributes);
    }

    @Override
    public int hashCode() {
        return Objects.hash(getName(), authorities, attributes);
    }

    @Override
    public String toString() {
        return "Name: ["
                + getName()
                + "], Granted Authorities: ["
                + authorities
                + "], User Attributes: ["
                + attributes
                + "]";
    }
}
