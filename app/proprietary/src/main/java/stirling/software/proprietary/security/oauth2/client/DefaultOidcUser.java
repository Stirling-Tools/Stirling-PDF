package stirling.software.proprietary.security.oauth2.client;

import java.util.Collection;
import java.util.HashMap;
import java.util.Map;

import stirling.software.common.security.GrantedAuthority;

/** An OIDC user; attributes merge UserInfo then ID token claims (the ID token wins). */
public class DefaultOidcUser extends DefaultOAuth2User implements OidcUser {

    private final OidcIdToken idToken;
    private final OidcUserInfo userInfo;

    public DefaultOidcUser(
            Collection<? extends GrantedAuthority> authorities, OidcIdToken idToken) {
        this(authorities, idToken, null, "sub");
    }

    public DefaultOidcUser(
            Collection<? extends GrantedAuthority> authorities,
            OidcIdToken idToken,
            String nameAttributeKey) {
        this(authorities, idToken, null, nameAttributeKey);
    }

    public DefaultOidcUser(
            Collection<? extends GrantedAuthority> authorities,
            OidcIdToken idToken,
            OidcUserInfo userInfo) {
        this(authorities, idToken, userInfo, "sub");
    }

    public DefaultOidcUser(
            Collection<? extends GrantedAuthority> authorities,
            OidcIdToken idToken,
            OidcUserInfo userInfo,
            String nameAttributeKey) {
        super(authorities, collectClaims(idToken, userInfo), nameAttributeKey);
        this.idToken = idToken;
        this.userInfo = userInfo;
    }

    static Map<String, Object> collectClaims(OidcIdToken idToken, OidcUserInfo userInfo) {
        if (idToken == null) {
            throw new IllegalArgumentException("idToken cannot be null");
        }
        Map<String, Object> claims = new HashMap<>();
        if (userInfo != null) {
            claims.putAll(userInfo.getClaims());
        }
        claims.putAll(idToken.getClaims());
        return claims;
    }

    @Override
    public Map<String, Object> getClaims() {
        return getAttributes();
    }

    @Override
    public OidcIdToken getIdToken() {
        return idToken;
    }

    @Override
    public OidcUserInfo getUserInfo() {
        return userInfo;
    }
}
