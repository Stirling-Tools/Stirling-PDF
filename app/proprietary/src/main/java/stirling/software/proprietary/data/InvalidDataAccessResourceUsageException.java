package stirling.software.proprietary.data;

public class InvalidDataAccessResourceUsageException extends DataAccessException {
    public InvalidDataAccessResourceUsageException(String message) {
        super(message);
    }

    public InvalidDataAccessResourceUsageException(String message, Throwable cause) {
        super(message, cause);
    }
}
