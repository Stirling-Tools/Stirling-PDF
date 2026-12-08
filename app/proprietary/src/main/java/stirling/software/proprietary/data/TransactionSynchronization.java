package stirling.software.proprietary.data;

/** Callbacks around the completion of the current transaction. */
public interface TransactionSynchronization {
    int STATUS_COMMITTED = 0;
    int STATUS_ROLLED_BACK = 1;
    int STATUS_UNKNOWN = 2;

    default void beforeCommit(boolean readOnly) {}

    default void beforeCompletion() {}

    /** Runs after commit, outside the finished transaction; data access here starts a new one. */
    default void afterCommit() {}

    default void afterCompletion(int status) {}
}
