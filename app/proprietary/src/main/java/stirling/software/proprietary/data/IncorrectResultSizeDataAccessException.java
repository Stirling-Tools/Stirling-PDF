package stirling.software.proprietary.data;

/** A single-row query found more than one row. */
public class IncorrectResultSizeDataAccessException extends DataAccessException {
    public IncorrectResultSizeDataAccessException(String message) {
        super(message);
    }

    public IncorrectResultSizeDataAccessException(String message, Throwable cause) {
        super(message, cause);
    }
}
