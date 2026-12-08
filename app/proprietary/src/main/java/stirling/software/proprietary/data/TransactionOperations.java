package stirling.software.proprietary.data;

import java.util.function.Consumer;

/** Callback-style transaction runner, as Spring's TransactionOperations. */
public interface TransactionOperations {

    <T> T execute(TransactionCallback<T> action);

    default void executeWithoutResult(Consumer<TransactionStatus> action) {
        execute(
                status -> {
                    action.accept(status);
                    return null;
                });
    }

    /** Runs callbacks directly with no transaction (tests and non-JPA wiring). */
    static TransactionOperations withoutTransaction() {
        TransactionStatus none =
                new TransactionStatus() {
                    private boolean rollbackOnly;

                    @Override
                    public boolean isNewTransaction() {
                        return false;
                    }

                    @Override
                    public boolean hasTransaction() {
                        return false;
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
                        return false;
                    }
                };
        return new TransactionOperations() {
            @Override
            public <T> T execute(TransactionCallback<T> action) {
                return action.doInTransaction(none);
            }
        };
    }
}
