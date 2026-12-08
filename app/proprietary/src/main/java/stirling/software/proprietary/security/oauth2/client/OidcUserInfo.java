package stirling.software.proprietary.security.oauth2.client;

import java.io.Serializable;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Claims returned by the OIDC UserInfo endpoint. */
public class OidcUserInfo implements ClaimAccessor, Serializable {

    private final Map<String, Object> claims;

    public OidcUserInfo(Map<String, Object> claims) {
        if (claims == null || claims.isEmpty()) {
            throw new IllegalArgumentException("claims cannot be empty");
        }
        this.claims = Collections.unmodifiableMap(new LinkedHashMap<>(claims));
    }

    @Override
    public Map<String, Object> getClaims() {
        return claims;
    }

    public String getSubject() {
        return getClaimAsString("sub");
    }
}
