package stirling.software.common.security;

public class AuthenticationServiceException extends AuthenticationException {

    public AuthenticationServiceException(String message) {
        super(message);
    }

    public AuthenticationServiceException(String message, Throwable cause) {
        super(message, cause);
    }
}
