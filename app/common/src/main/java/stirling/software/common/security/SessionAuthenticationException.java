package stirling.software.common.security;

public class SessionAuthenticationException extends AuthenticationException {

    public SessionAuthenticationException(String message) {
        super(message);
    }

    public SessionAuthenticationException(String message, Throwable cause) {
        super(message, cause);
    }
}
