package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class InternalAuthenticationServiceException extends AuthenticationException {

    public InternalAuthenticationServiceException(String message) {
        super(message);
    }

    public InternalAuthenticationServiceException(String message, Throwable cause) {
        super(message, cause);
    }
}
