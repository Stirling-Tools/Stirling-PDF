package stirling.software.common.security;

public class InvalidCookieException extends RememberMeAuthenticationException {

    public InvalidCookieException(String message) {
        super(message);
    }

    public InvalidCookieException(String message, Throwable cause) {
        super(message, cause);
    }
}
