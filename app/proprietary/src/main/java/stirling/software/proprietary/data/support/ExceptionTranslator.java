package stirling.software.proprietary.data.support;

import org.hibernate.HibernateException;
import org.hibernate.StaleStateException;
import org.hibernate.exception.ConstraintViolationException;
import org.hibernate.exception.DataException;
import org.hibernate.exception.SQLGrammarException;

import jakarta.persistence.EntityExistsException;
import jakarta.persistence.EntityNotFoundException;
import jakarta.persistence.LockTimeoutException;
import jakarta.persistence.NoResultException;
import jakarta.persistence.NonUniqueResultException;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import jakarta.persistence.PessimisticLockException;

import stirling.software.proprietary.data.DataAccessException;
import stirling.software.proprietary.data.DataIntegrityViolationException;
import stirling.software.proprietary.data.EmptyResultDataAccessException;
import stirling.software.proprietary.data.IncorrectResultSizeDataAccessException;
import stirling.software.proprietary.data.InvalidDataAccessApiUsageException;
import stirling.software.proprietary.data.InvalidDataAccessResourceUsageException;
import stirling.software.proprietary.data.OptimisticLockingFailureException;
import stirling.software.proprietary.data.UncategorizedDataAccessException;

/** Spring's JPA exception translation: persistence failures become {@link DataAccessException}s. */
public final class ExceptionTranslator {

    private ExceptionTranslator() {}

    public static RuntimeException translate(RuntimeException e) {
        if (e instanceof DataAccessException) {
            return e;
        }
        if (e instanceof IllegalArgumentException || e instanceof IllegalStateException) {
            return new InvalidDataAccessApiUsageException(e.getMessage(), e);
        }
        if (!(e instanceof PersistenceException) && !(e instanceof HibernateException)) {
            return e;
        }
        String message = e.getMessage();
        if (e instanceof NoResultException) {
            return new EmptyResultDataAccessException(message, 1);
        }
        if (e instanceof NonUniqueResultException) {
            return new IncorrectResultSizeDataAccessException(message, e);
        }
        if (e instanceof OptimisticLockException || has(e, StaleStateException.class)) {
            return new OptimisticLockingFailureException(message, e);
        }
        if (e instanceof EntityExistsException
                || has(e, ConstraintViolationException.class)
                || has(e, DataException.class)) {
            return new DataIntegrityViolationException(message, e);
        }
        String state = sqlState(e);
        if (state != null && state.startsWith("23")) {
            return new DataIntegrityViolationException(message, e);
        }
        if (has(e, SQLGrammarException.class) || (state != null && state.startsWith("42"))) {
            return new InvalidDataAccessResourceUsageException(message, e);
        }
        if (e instanceof EntityNotFoundException) {
            return new InvalidDataAccessApiUsageException(message, e);
        }
        if (e instanceof PessimisticLockException || e instanceof LockTimeoutException) {
            return new UncategorizedDataAccessException(message, e);
        }
        return new UncategorizedDataAccessException(message, e);
    }

    /**
     * For a failed commit: the persistence failure behind it (causes and suppressed), translated,
     * or {@code null} when there is none.
     */
    public static RuntimeException translateCause(Throwable failure) {
        java.util.ArrayDeque<Throwable> queue = new java.util.ArrayDeque<>();
        java.util.Set<Throwable> seen =
                java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        queue.add(failure);
        while (!queue.isEmpty()) {
            Throwable t = queue.poll();
            if (!seen.add(t)) {
                continue;
            }
            if (t instanceof DataAccessException d) {
                return d;
            }
            if (t instanceof PersistenceException || t instanceof HibernateException) {
                return translate((RuntimeException) t);
            }
            if (t instanceof java.sql.SQLException sql) {
                return translate(new org.hibernate.JDBCException(sql.getMessage(), sql) {});
            }
            if (t.getCause() != null) {
                queue.add(t.getCause());
            }
            queue.addAll(java.util.List.of(t.getSuppressed()));
        }
        return null;
    }

    private static String sqlState(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause() == t ? null : t.getCause()) {
            if (t instanceof java.sql.SQLException sql && sql.getSQLState() != null) {
                return sql.getSQLState();
            }
        }
        return null;
    }

    private static boolean has(Throwable e, Class<? extends Throwable> type) {
        for (Throwable t = e; t != null; t = t.getCause() == t ? null : t.getCause()) {
            if (type.isInstance(t)) {
                return true;
            }
        }
        return false;
    }
}
