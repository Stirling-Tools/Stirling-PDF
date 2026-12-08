package stirling.software.proprietary.data;

public class DataIntegrityViolationException extends DataAccessException {
    public DataIntegrityViolationException(String message) {
        super(message);
    }

    public DataIntegrityViolationException(String message, Throwable cause) {
        super(message, cause);
    }
}
