package stirling.software.common.security;

/** Authentication failure carrying an {@link OAuth2Error}. */
public class OAuth2AuthenticationException extends AuthenticationException {

    private final OAuth2Error error;

    public OAuth2AuthenticationException(String errorCode) {
        this(new OAuth2Error(errorCode));
    }

    public OAuth2AuthenticationException(OAuth2Error error) {
        this(error, error.getDescription() != null ? error.getDescription() : "");
    }

    public OAuth2AuthenticationException(OAuth2Error error, Throwable cause) {
        this(error, cause.getMessage(), cause);
    }

    public OAuth2AuthenticationException(OAuth2Error error, String message) {
        super(message);
        this.error = error;
    }

    public OAuth2AuthenticationException(OAuth2Error error, String message, Throwable cause) {
        super(message, cause);
        this.error = error;
    }

    public OAuth2Error getError() {
        return error;
    }
}
