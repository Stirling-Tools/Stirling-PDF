package stirling.software.proprietary.security.oauth2.client;

/** How the client authenticates to the token endpoint. */
public record ClientAuthenticationMethod(String value) {

    public static final ClientAuthenticationMethod CLIENT_SECRET_BASIC =
            new ClientAuthenticationMethod("client_secret_basic");
    public static final ClientAuthenticationMethod CLIENT_SECRET_POST =
            new ClientAuthenticationMethod("client_secret_post");
    public static final ClientAuthenticationMethod NONE = new ClientAuthenticationMethod("none");

    public String getValue() {
        return value;
    }
}
