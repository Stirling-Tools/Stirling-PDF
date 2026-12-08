package stirling.software.proprietary.data;

/** A repository was called incorrectly, for example with a null id. */
public class InvalidDataAccessApiUsageException extends DataAccessException {
    public InvalidDataAccessApiUsageException(String message, Throwable cause) {
        super(message, cause);
    }
}
