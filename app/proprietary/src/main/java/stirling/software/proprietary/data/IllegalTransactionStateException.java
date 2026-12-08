package stirling.software.proprietary.data;

/** The propagation asked for conflicts with whether a transaction is already running. */
public class IllegalTransactionStateException extends TransactionException {
    public IllegalTransactionStateException(String message) {
        super(message);
    }
}
