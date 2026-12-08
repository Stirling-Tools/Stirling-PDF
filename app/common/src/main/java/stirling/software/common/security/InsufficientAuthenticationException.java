package stirling.software.common.security;

public class InsufficientAuthenticationException extends AuthenticationException {

    public InsufficientAuthenticationException(String message) {
        super(message);
    }

    public InsufficientAuthenticationException(String message, Throwable cause) {
        super(message, cause);
    }
}
