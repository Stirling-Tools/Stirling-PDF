package stirling.software.proprietary.data;

/** A data-access failure with no more specific category. */
public class UncategorizedDataAccessException extends DataAccessException {
    public UncategorizedDataAccessException(String message, Throwable cause) {
        super(message, cause);
    }
}
