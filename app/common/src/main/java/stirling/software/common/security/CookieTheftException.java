package stirling.software.common.security;

public class CookieTheftException extends RememberMeAuthenticationException {

    public CookieTheftException(String message) {
        super(message);
    }

    public CookieTheftException(String message, Throwable cause) {
        super(message, cause);
    }
}
