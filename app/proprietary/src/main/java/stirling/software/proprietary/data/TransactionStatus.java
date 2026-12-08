package stirling.software.proprietary.data;

/** Handle on the transaction a {@link TransactionTemplate} callback runs in. */
public interface TransactionStatus {
    boolean isNewTransaction();

    boolean hasTransaction();

    void setRollbackOnly();

    boolean isRollbackOnly();

    boolean isCompleted();
}
