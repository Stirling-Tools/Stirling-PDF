package stirling.software.proprietary.data;

/** Runs a callback in a transaction: commits on return, rolls back on any runtime exception. */
public class TransactionTemplate implements TransactionDefinition, TransactionOperations {

    private final PlatformTransactionManager transactionManager;
    private int propagationBehavior = PROPAGATION_REQUIRED;
    private int isolationLevel = ISOLATION_DEFAULT;
    private int timeout = TIMEOUT_DEFAULT;
    private boolean readOnly;

    public TransactionTemplate(PlatformTransactionManager transactionManager) {
        this.transactionManager = transactionManager;
    }

    public TransactionTemplate(
            PlatformTransactionManager transactionManager, TransactionDefinition definition) {
        this(transactionManager);
        this.propagationBehavior = definition.getPropagationBehavior();
        this.isolationLevel = definition.getIsolationLevel();
        this.timeout = definition.getTimeout();
        this.readOnly = definition.isReadOnly();
    }

    public PlatformTransactionManager getTransactionManager() {
        return transactionManager;
    }

    @Override
    public <T> T execute(TransactionCallback<T> action) {
        TransactionStatus status = transactionManager.getTransaction(this);
        T result;
        try {
            result = action.doInTransaction(status);
        } catch (RuntimeException | Error ex) {
            rollbackOnException(status, ex);
            throw ex;
        }
        transactionManager.commit(status);
        return result;
    }

    private void rollbackOnException(TransactionStatus status, Throwable ex) {
        try {
            transactionManager.rollback(status);
        } catch (RuntimeException | Error rollbackEx) {
            rollbackEx.addSuppressed(ex);
            throw rollbackEx;
        }
    }

    public void setPropagationBehavior(int propagationBehavior) {
        this.propagationBehavior = propagationBehavior;
    }

    @Override
    public int getPropagationBehavior() {
        return propagationBehavior;
    }

    public void setIsolationLevel(int isolationLevel) {
        this.isolationLevel = isolationLevel;
    }

    @Override
    public int getIsolationLevel() {
        return isolationLevel;
    }

    public void setTimeout(int timeout) {
        this.timeout = timeout;
    }

    @Override
    public int getTimeout() {
        return timeout;
    }

    public void setReadOnly(boolean readOnly) {
        this.readOnly = readOnly;
    }

    @Override
    public boolean isReadOnly() {
        return readOnly;
    }
}
