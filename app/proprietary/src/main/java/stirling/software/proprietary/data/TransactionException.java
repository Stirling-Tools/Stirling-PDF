package stirling.software.proprietary.data;

/** A transaction could not begin, commit or roll back as asked. */
public class TransactionException extends RuntimeException {
    public TransactionException(String message) {
        super(message);
    }

    public TransactionException(String message, Throwable cause) {
        super(message, cause);
    }
}
