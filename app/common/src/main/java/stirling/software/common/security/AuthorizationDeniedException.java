package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class AuthorizationDeniedException extends AccessDeniedException {

    public AuthorizationDeniedException(String message) {
        super(message);
    }

    public AuthorizationDeniedException(String message, Throwable cause) {
        super(message, cause);
    }
}
