package stirling.software.proprietary.security.oauth2.client;

/** The {@code OIDC_USER} authority carrying the ID token and UserInfo claims. */
public class OidcUserAuthority extends OAuth2UserAuthority {

    private final OidcIdToken idToken;
    private final OidcUserInfo userInfo;

    public OidcUserAuthority(OidcIdToken idToken) {
        this(idToken, null);
    }

    public OidcUserAuthority(OidcIdToken idToken, OidcUserInfo userInfo) {
        this("OIDC_USER", idToken, userInfo, "sub");
    }

    public OidcUserAuthority(
            String authority,
            OidcIdToken idToken,
            OidcUserInfo userInfo,
            String userNameAttributeName) {
        super(authority, DefaultOidcUser.collectClaims(idToken, userInfo), userNameAttributeName);
        this.idToken = idToken;
        this.userInfo = userInfo;
    }

    public OidcIdToken getIdToken() {
        return idToken;
    }

    public OidcUserInfo getUserInfo() {
        return userInfo;
    }
}
