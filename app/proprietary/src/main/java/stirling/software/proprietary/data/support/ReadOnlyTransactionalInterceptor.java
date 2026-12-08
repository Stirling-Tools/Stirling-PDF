package stirling.software.proprietary.data.support;

import org.hibernate.FlushMode;
import org.hibernate.Session;

import jakarta.annotation.Priority;
import jakarta.inject.Inject;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;
import jakarta.persistence.EntityManager;
import jakarta.transaction.Status;
import jakarta.transaction.TransactionManager;

import stirling.software.proprietary.data.ReadOnlyTransactional;

/**
 * Starts the read-only transaction itself, before the JTA interceptor would start a writable one.
 */
@ReadOnlyTransactional
@Interceptor
@Priority(Interceptor.Priority.PLATFORM_BEFORE + 190)
public class ReadOnlyTransactionalInterceptor {

    @Inject TransactionManager tm;
    @Inject EntityManager entityManager;

    @AroundInvoke
    Object readOnly(InvocationContext ctx) throws Exception {
        // A method-level @Transactional overrides a class-level read-only one, as in Spring.
        java.lang.reflect.Method method = ctx.getMethod();
        boolean writableOverride =
                method != null
                        && method.isAnnotationPresent(jakarta.transaction.Transactional.class)
                        && !method.isAnnotationPresent(ReadOnlyTransactional.class);
        if (writableOverride || tm.getStatus() != Status.STATUS_NO_TRANSACTION) {
            return ctx.proceed();
        }
        tm.begin();
        try {
            Session session = entityManager.unwrap(Session.class);
            session.setDefaultReadOnly(true);
            session.setHibernateFlushMode(FlushMode.MANUAL);
            Object result = ctx.proceed();
            tm.commit();
            return result;
        } finally {
            Transactions.rollbackQuietly(tm);
        }
    }
}
