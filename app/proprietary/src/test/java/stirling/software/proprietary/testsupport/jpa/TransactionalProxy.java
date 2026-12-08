package stirling.software.proprietary.testsupport.jpa;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

import org.hibernate.FlushMode;
import org.hibernate.Session;
import org.mockito.Mockito;

import jakarta.persistence.EntityManager;
import jakarta.transaction.HeuristicMixedException;
import jakarta.transaction.HeuristicRollbackException;
import jakarta.transaction.RollbackException;
import jakarta.transaction.Status;
import jakarta.transaction.Transaction;
import jakarta.transaction.TransactionManager;
import jakarta.transaction.Transactional;
import jakarta.transaction.TransactionalException;

import stirling.software.proprietary.data.ReadOnlyTransactional;
import stirling.software.proprietary.data.support.ExceptionTranslator;

/**
 * Applies {@code @Transactional} / {@code @ReadOnlyTransactional} the way Narayana's interceptor
 * and main's read-only and commit-translation interceptors do at runtime (no self-invocation).
 */
final class TransactionalProxy {

    private TransactionalProxy() {}

    static boolean applies(Class<?> type) {
        if (type.isAnnotationPresent(Transactional.class)
                || type.isAnnotationPresent(ReadOnlyTransactional.class)) {
            return true;
        }
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Method m : c.getDeclaredMethods()) {
                if (m.isAnnotationPresent(Transactional.class)
                        || m.isAnnotationPresent(ReadOnlyTransactional.class)) {
                    return true;
                }
            }
        }
        return false;
    }

    @SuppressWarnings("unchecked")
    static <T> T wrap(T target, TransactionManager tm, EntityManager em) {
        Class<T> type = (Class<T>) target.getClass();
        return Mockito.mock(
                type,
                Mockito.withSettings()
                        .defaultAnswer(
                                invocation ->
                                        invoke(
                                                target,
                                                invocation.getMethod(),
                                                invocation.getArguments(),
                                                tm,
                                                em))
                        .stubOnly());
    }

    private static Object invoke(
            Object target, Method method, Object[] args, TransactionManager tm, EntityManager em)
            throws Throwable {
        Transactional tx = method.getAnnotation(Transactional.class);
        boolean readOnly = tx == null && method.isAnnotationPresent(ReadOnlyTransactional.class);
        if (tx == null && !readOnly) {
            tx = target.getClass().getAnnotation(Transactional.class);
            readOnly =
                    tx == null
                            && target.getClass().isAnnotationPresent(ReadOnlyTransactional.class);
        }
        if (readOnly) {
            return readOnly(target, method, args, tm, em);
        }
        if (tx == null || method.getDeclaringClass() == Object.class) {
            return call(target, method, args);
        }
        boolean active = tm.getStatus() != Status.STATUS_NO_TRANSACTION;
        switch (tx.value()) {
            case MANDATORY:
                if (!active) {
                    throw new TransactionalException(
                            "No transaction for MANDATORY",
                            new jakarta.transaction.TransactionRequiredException());
                }
                return joined(target, method, args, tm, tx);
            case NEVER:
                if (active) {
                    throw new TransactionalException(
                            "Transaction active for NEVER",
                            new jakarta.transaction.InvalidTransactionException());
                }
                return call(target, method, args);
            case SUPPORTS:
                return active ? joined(target, method, args, tm, tx) : call(target, method, args);
            case NOT_SUPPORTED:
                {
                    Transaction suspended = active ? tm.suspend() : null;
                    try {
                        return call(target, method, args);
                    } finally {
                        if (suspended != null) {
                            tm.resume(suspended);
                        }
                    }
                }
            case REQUIRES_NEW:
                {
                    Transaction suspended = active ? tm.suspend() : null;
                    try {
                        return fresh(target, method, args, tm, tx);
                    } finally {
                        if (suspended != null) {
                            tm.resume(suspended);
                        }
                    }
                }
            default:
                return active
                        ? joined(target, method, args, tm, tx)
                        : fresh(target, method, args, tm, tx);
        }
    }

    private static Object joined(
            Object target, Method method, Object[] args, TransactionManager tm, Transactional tx)
            throws Throwable {
        try {
            return call(target, method, args);
        } catch (Throwable t) {
            if (rollsBack(tx, t)) {
                tm.setRollbackOnly();
            }
            throw t;
        }
    }

    private static Object fresh(
            Object target, Method method, Object[] args, TransactionManager tm, Transactional tx)
            throws Throwable {
        tm.begin();
        Object result;
        try {
            result = call(target, method, args);
        } catch (Throwable t) {
            if (rollsBack(tx, t)) {
                tm.rollback();
            } else {
                commit(tm);
            }
            throw t;
        }
        commit(tm);
        return result;
    }

    private static void commit(TransactionManager tm) throws Exception {
        if (tm.getStatus() == Status.STATUS_MARKED_ROLLBACK) {
            tm.rollback();
            return;
        }
        try {
            tm.commit();
        } catch (RollbackException | HeuristicMixedException | HeuristicRollbackException e) {
            RuntimeException translated = ExceptionTranslator.translateCause(e);
            throw translated != null ? translated : e;
        }
    }

    private static Object readOnly(
            Object target, Method method, Object[] args, TransactionManager tm, EntityManager em)
            throws Throwable {
        if (tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
            return call(target, method, args);
        }
        tm.begin();
        try {
            Session session = em.unwrap(Session.class);
            session.setDefaultReadOnly(true);
            session.setHibernateFlushMode(FlushMode.MANUAL);
            Object result = call(target, method, args);
            tm.commit();
            return result;
        } finally {
            if (tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
                tm.rollback();
            }
        }
    }

    private static boolean rollsBack(Transactional tx, Throwable t) {
        for (Class<?> c : tx.dontRollbackOn()) {
            if (c.isInstance(t)) {
                return false;
            }
        }
        for (Class<?> c : tx.rollbackOn()) {
            if (c.isInstance(t)) {
                return true;
            }
        }
        return t instanceof RuntimeException || t instanceof Error;
    }

    private static Object call(Object target, Method method, Object[] args) throws Throwable {
        try {
            method.setAccessible(true);
            return method.invoke(target, args);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
    }
}
