package stirling.software.proprietary.data;

/** Begins, commits and rolls back transactions for {@link TransactionTemplate}. */
public interface PlatformTransactionManager {
    TransactionStatus getTransaction(TransactionDefinition definition);

    void commit(TransactionStatus status);

    void rollback(TransactionStatus status);
}
