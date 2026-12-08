package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class BadJwtException extends JwtException {

    public BadJwtException(String message) {
        super(message);
    }

    public BadJwtException(String message, Throwable cause) {
        super(message, cause);
    }
}
