package stirling.software.common.security;

import java.io.Serializable;

/** A permission or role held by an authenticated principal, e.g. {@code ROLE_ADMIN}. */
public interface GrantedAuthority extends Serializable {
    String getAuthority();
}
