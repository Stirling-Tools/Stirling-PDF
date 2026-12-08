package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class DisabledException extends AccountStatusException {

    public DisabledException(String message) {
        super(message);
    }

    public DisabledException(String message, Throwable cause) {
        super(message, cause);
    }
}
