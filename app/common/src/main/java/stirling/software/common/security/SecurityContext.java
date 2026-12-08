package stirling.software.common.security;

import java.io.Serializable;

/** Holds the {@link Authentication} of the current thread. */
public interface SecurityContext extends Serializable {

    Authentication getAuthentication();

    void setAuthentication(Authentication authentication);
}
