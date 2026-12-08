package stirling.software.common.security;

import java.util.Objects;

/** {@link GrantedAuthority} backed by a string. */
public final class SimpleGrantedAuthority implements GrantedAuthority {

    private final String role;

    public SimpleGrantedAuthority(String role) {
        this.role = Objects.requireNonNull(role, "role");
    }

    @Override
    public String getAuthority() {
        return role;
    }

    @Override
    public boolean equals(Object o) {
        return o instanceof SimpleGrantedAuthority other && role.equals(other.role);
    }

    @Override
    public int hashCode() {
        return role.hashCode();
    }

    @Override
    public String toString() {
        return role;
    }
}
