package stirling.software.proprietary.data.support;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.transaction.HeuristicMixedException;
import jakarta.transaction.HeuristicRollbackException;
import jakarta.transaction.NotSupportedException;
import jakarta.transaction.RollbackException;
import jakarta.transaction.Status;
import jakarta.transaction.SystemException;
import jakarta.transaction.Transaction;
import jakarta.transaction.TransactionManager;

import stirling.software.proprietary.data.IllegalTransactionStateException;
import stirling.software.proprietary.data.PlatformTransactionManager;
import stirling.software.proprietary.data.TransactionDefinition;
import stirling.software.proprietary.data.TransactionException;
import stirling.software.proprietary.data.TransactionStatus;

/** {@link PlatformTransactionManager} over the Narayana JTA transaction manager. */
@ApplicationScoped
public class JtaPlatformTransactionManager implements PlatformTransactionManager {

    private final TransactionManager tm;

    @Inject
    public JtaPlatformTransactionManager(TransactionManager tm) {
        this.tm = tm;
    }

    @Override
    public TransactionStatus getTransaction(TransactionDefinition definition) {
        try {
            boolean existing = tm.getStatus() != Status.STATUS_NO_TRANSACTION;
            return switch (definition.getPropagationBehavior()) {
                case TransactionDefinition.PROPAGATION_SUPPORTS ->
                        new Status_(existing, false, null);
                case TransactionDefinition.PROPAGATION_MANDATORY -> {
                    if (!existing) {
                        throw new IllegalTransactionStateException(
                                "No existing transaction found for propagation 'mandatory'");
                    }
                    yield new Status_(true, false, null);
                }
                case TransactionDefinition.PROPAGATION_REQUIRES_NEW -> {
                    Transaction suspended = existing ? tm.suspend() : null;
                    try {
                        begin(definition);
                    } catch (RuntimeException e) {
                        resume(suspended);
                        throw e;
                    }
                    yield new Status_(true, true, suspended);
                }
                case TransactionDefinition.PROPAGATION_NOT_SUPPORTED ->
                        new Status_(false, false, existing ? tm.suspend() : null);
                case TransactionDefinition.PROPAGATION_NEVER -> {
                    if (existing) {
                        throw new IllegalTransactionStateException(
                                "Existing transaction found for propagation 'never'");
                    }
                    yield new Status_(false, false, null);
                }
                default -> {
                    if (existing) {
                        yield new Status_(true, false, null);
                    }
                    begin(definition);
                    yield new Status_(true, true, null);
                }
            };
        } catch (SystemException e) {
            throw new TransactionException("Could not begin transaction", e);
        }
    }

    private void begin(TransactionDefinition definition) throws SystemException {
        try {
            if (definition.getTimeout() > 0) {
                tm.setTransactionTimeout(definition.getTimeout());
            }
            tm.begin();
        } catch (NotSupportedException e) {
            throw new TransactionException("Could not begin transaction", e);
        } finally {
            if (definition.getTimeout() > 0) {
                tm.setTransactionTimeout(0);
            }
        }
    }

    @Override
    public void commit(TransactionStatus status) {
        Status_ s = (Status_) status;
        try {
            if (s.newTransaction) {
                if (s.rollbackOnly || tm.getStatus() == Status.STATUS_MARKED_ROLLBACK) {
                    tm.rollback();
                    if (!s.rollbackOnly) {
                        throw new TransactionException(
                                "Transaction rolled back because it has been marked as rollback-only");
                    }
                } else {
                    tm.commit();
                }
            } else if (s.hasTransaction && s.rollbackOnly) {
                tm.setRollbackOnly();
            }
        } catch (RollbackException | HeuristicMixedException | HeuristicRollbackException e) {
            RuntimeException translated = ExceptionTranslator.translateCause(e);
            throw translated != null
                    ? translated
                    : new TransactionException("Transaction rolled back on commit", e);
        } catch (SystemException e) {
            throw new TransactionException("Could not commit transaction", e);
        } finally {
            s.completed = true;
            resume(s.suspended);
        }
    }

    @Override
    public void rollback(TransactionStatus status) {
        Status_ s = (Status_) status;
        try {
            if (s.newTransaction) {
                tm.rollback();
            } else if (s.hasTransaction && tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
                tm.setRollbackOnly();
            }
        } catch (SystemException e) {
            throw new TransactionException("Could not roll back transaction", e);
        } finally {
            s.completed = true;
            resume(s.suspended);
        }
    }

    private void resume(Transaction suspended) {
        if (suspended == null) {
            return;
        }
        try {
            tm.resume(suspended);
        } catch (Exception e) {
            throw new TransactionException("Could not resume suspended transaction", e);
        }
    }

    private static final class Status_ implements TransactionStatus {
        final boolean hasTransaction;
        final boolean newTransaction;
        final Transaction suspended;
        boolean rollbackOnly;
        boolean completed;

        Status_(boolean hasTransaction, boolean newTransaction, Transaction suspended) {
            this.hasTransaction = hasTransaction;
            this.newTransaction = newTransaction;
            this.suspended = suspended;
        }

        @Override
        public boolean isNewTransaction() {
            return newTransaction;
        }

        @Override
        public boolean hasTransaction() {
            return hasTransaction;
        }

        @Override
        public void setRollbackOnly() {
            rollbackOnly = true;
        }

        @Override
        public boolean isRollbackOnly() {
            return rollbackOnly;
        }

        @Override
        public boolean isCompleted() {
            return completed;
        }
    }
}
