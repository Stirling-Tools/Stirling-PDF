package stirling.software.proprietary.data;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import io.quarkus.arc.Arc;
import io.quarkus.arc.ArcContainer;

import jakarta.transaction.Status;
import jakarta.transaction.SystemException;
import jakarta.transaction.Transaction;
import jakarta.transaction.TransactionManager;

import lombok.extern.slf4j.Slf4j;

/**
 * Registers {@link TransactionSynchronization}s on the current JTA transaction. {@link
 * #initSynchronization()} switches the thread to a manual list, which tests drive by hand.
 */
@Slf4j
public final class TransactionSynchronizationManager {

    private static final ThreadLocal<List<TransactionSynchronization>> MANUAL = new ThreadLocal<>();

    private TransactionSynchronizationManager() {}

    public static boolean isSynchronizationActive() {
        return MANUAL.get() != null || jtaActive();
    }

    public static boolean isActualTransactionActive() {
        return jtaActive();
    }

    public static void initSynchronization() {
        if (MANUAL.get() != null) {
            throw new IllegalStateException(
                    "Cannot activate transaction synchronization - already active");
        }
        MANUAL.set(new ArrayList<>());
    }

    public static void clearSynchronization() {
        if (MANUAL.get() == null) {
            throw new IllegalStateException(
                    "Cannot deactivate transaction synchronization - not active");
        }
        MANUAL.remove();
    }

    public static void clear() {
        MANUAL.remove();
    }

    /** Manually registered synchronizations; empty when they live on a JTA transaction. */
    public static List<TransactionSynchronization> getSynchronizations() {
        List<TransactionSynchronization> manual = MANUAL.get();
        if (manual == null) {
            if (!jtaActive()) {
                throw new IllegalStateException("Transaction synchronization is not active");
            }
            return List.of();
        }
        return Collections.unmodifiableList(new ArrayList<>(manual));
    }

    public static void registerSynchronization(TransactionSynchronization synchronization) {
        List<TransactionSynchronization> manual = MANUAL.get();
        if (manual != null) {
            manual.add(synchronization);
            return;
        }
        ArcContainer container = Arc.container();
        if (!jtaActive()) {
            throw new IllegalStateException("Transaction synchronization is not active");
        }
        TransactionManager tm = container.instance(TransactionManager.class).get();
        // Regular, not interposed: Agroal's interposed sync returns the tx connection first
        try {
            tm.getTransaction().registerSynchronization(new JtaAdapter(synchronization, tm));
        } catch (jakarta.transaction.RollbackException | SystemException e) {
            throw new IllegalStateException("Could not register synchronization", e);
        }
    }

    private static boolean jtaActive() {
        ArcContainer container = Arc.container();
        if (container == null || !container.isRunning()) {
            return false;
        }
        try {
            int status = container.instance(TransactionManager.class).get().getStatus();
            return status == Status.STATUS_ACTIVE || status == Status.STATUS_MARKED_ROLLBACK;
        } catch (SystemException e) {
            return false;
        }
    }

    /**
     * Maps JTA completion onto the Spring callbacks; after-completion runs with the tx suspended.
     */
    private record JtaAdapter(TransactionSynchronization delegate, TransactionManager tm)
            implements jakarta.transaction.Synchronization {

        @Override
        public void beforeCompletion() {
            delegate.beforeCommit(false);
            delegate.beforeCompletion();
        }

        @Override
        public void afterCompletion(int status) {
            Transaction finished = null;
            try {
                finished = tm.suspend();
            } catch (SystemException | RuntimeException e) {
                log.debug("Could not suspend finished transaction", e);
            }
            try {
                if (status == Status.STATUS_COMMITTED) {
                    delegate.afterCommit();
                    delegate.afterCompletion(TransactionSynchronization.STATUS_COMMITTED);
                } else if (status == Status.STATUS_ROLLEDBACK) {
                    delegate.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
                } else {
                    delegate.afterCompletion(TransactionSynchronization.STATUS_UNKNOWN);
                }
            } catch (RuntimeException e) {
                log.error("TransactionSynchronization.afterCompletion threw exception", e);
            } finally {
                if (finished != null) {
                    try {
                        tm.resume(finished);
                    } catch (Exception e) {
                        log.debug("Could not resume finished transaction", e);
                    }
                }
            }
        }
    }
}
