package stirling.software.proprietary.data;

/** A versioned row changed underneath the caller. */
public class OptimisticLockingFailureException extends DataAccessException {
    public OptimisticLockingFailureException(String message) {
        super(message);
    }

    public OptimisticLockingFailureException(String message, Throwable cause) {
        super(message, cause);
    }
}
