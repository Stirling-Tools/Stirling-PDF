package stirling.software.common.security;

/** Security failure; mirrors the exception callers already catch. */
public class LockedException extends AccountStatusException {

    public LockedException(String message) {
        super(message);
    }

    public LockedException(String message, Throwable cause) {
        super(message, cause);
    }
}
