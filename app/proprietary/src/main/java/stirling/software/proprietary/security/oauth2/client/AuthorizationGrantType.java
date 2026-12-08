package stirling.software.proprietary.security.oauth2.client;

/** OAuth 2.0 grant type; only the authorization code grant is used for login. */
public record AuthorizationGrantType(String value) {

    public static final AuthorizationGrantType AUTHORIZATION_CODE =
            new AuthorizationGrantType("authorization_code");

    public String getValue() {
        return value;
    }
}
