package stirling.software.proprietary.data;

import io.quarkus.arc.Arc;

import jakarta.transaction.Status;
import jakarta.transaction.SystemException;
import jakarta.transaction.TransactionManager;

/** Access to the current declarative transaction, as Spring's TransactionAspectSupport. */
public final class TransactionAspectSupport {

    private TransactionAspectSupport() {}

    public static TransactionStatus currentTransactionStatus() {
        TransactionManager tm = Arc.container().instance(TransactionManager.class).get();
        try {
            if (tm.getStatus() == Status.STATUS_NO_TRANSACTION) {
                throw new NoTransactionException(
                        "No transaction aspect-managed TransactionStatus in scope");
            }
        } catch (SystemException e) {
            throw new UncategorizedDataAccessException("Could not read transaction status", e);
        }
        return new TransactionStatus() {
            @Override
            public boolean isNewTransaction() {
                return false;
            }

            @Override
            public boolean hasTransaction() {
                return true;
            }

            @Override
            public void setRollbackOnly() {
                try {
                    tm.setRollbackOnly();
                } catch (SystemException e) {
                    throw new UncategorizedDataAccessException("Could not mark rollback-only", e);
                }
            }

            @Override
            public boolean isRollbackOnly() {
                try {
                    return tm.getStatus() == Status.STATUS_MARKED_ROLLBACK;
                } catch (SystemException e) {
                    return false;
                }
            }

            @Override
            public boolean isCompleted() {
                return false;
            }
        };
    }

    /** Thrown when no transaction is active. */
    public static class NoTransactionException extends TransactionException {
        public NoTransactionException(String msg) {
            super(msg);
        }
    }
}
