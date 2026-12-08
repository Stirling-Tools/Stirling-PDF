package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class AuthenticationCredentialsNotFoundException extends AuthenticationException {

    public AuthenticationCredentialsNotFoundException(String message) {
        super(message);
    }

    public AuthenticationCredentialsNotFoundException(String message, Throwable cause) {
        super(message, cause);
    }
}
