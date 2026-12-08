package stirling.software.proprietary.data.support;

import java.util.function.Supplier;

import io.quarkus.arc.Arc;
import io.quarkus.arc.ArcContainer;

import jakarta.persistence.EntityManager;
import jakarta.transaction.Status;
import jakarta.transaction.SystemException;
import jakarta.transaction.TransactionManager;

import stirling.software.proprietary.data.TransactionException;

/** Transaction helpers for the data shim. */
public final class Transactions {

    private Transactions() {}

    static TransactionManager manager() {
        ArcContainer container = Arc.container();
        if (container == null) {
            throw new IllegalStateException("No CDI container; repositories need a running app");
        }
        return container.instance(TransactionManager.class).get();
    }

    public static boolean active() {
        try {
            int status = manager().getStatus();
            return status == Status.STATUS_ACTIVE || status == Status.STATUS_MARKED_ROLLBACK;
        } catch (SystemException e) {
            return false;
        }
    }

    /**
     * Runs {@code work} in the caller's transaction, or in a new one that is flushed and committed
     * before returning, so constraint violations surface here as {@code DataAccessException}s.
     */
    public static <R> R inTransaction(EntityManager em, Supplier<R> work) {
        TransactionManager tm = manager();
        boolean begun = false;
        try {
            if (tm.getStatus() == Status.STATUS_NO_TRANSACTION) {
                tm.begin();
                begun = true;
            }
            R result = work.get();
            if (begun) {
                if (tm.getStatus() == Status.STATUS_MARKED_ROLLBACK) {
                    tm.rollback();
                } else {
                    em.flush();
                    tm.commit();
                }
                begun = false;
            }
            return result;
        } catch (RuntimeException e) {
            throw ExceptionTranslator.translate(e);
        } catch (Exception e) {
            RuntimeException translated = ExceptionTranslator.translateCause(e);
            throw translated != null
                    ? translated
                    : new TransactionException("Transaction failed", e);
        } finally {
            if (begun) {
                rollbackQuietly(tm);
            }
        }
    }

    static void rollbackQuietly(TransactionManager tm) {
        try {
            if (tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
                tm.rollback();
            }
        } catch (Exception ignored) {
            // the original failure is the one worth reporting
        }
    }
}
