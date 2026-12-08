package stirling.software.proprietary.data.support;

import jakarta.annotation.Priority;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;
import jakarta.transaction.Transactional;

/**
 * Spring's transaction manager translated commit failures (deferred constraint violations) into
 * {@code DataAccessException}s; JTA throws a {@code RollbackException}. Runs just outside the
 * Narayana interceptor that commits.
 */
public abstract class CommitTranslationInterceptor {

    @AroundInvoke
    Object translate(InvocationContext ctx) throws Exception {
        try {
            return ctx.proceed();
        } catch (jakarta.transaction.RollbackException
                | jakarta.transaction.HeuristicMixedException
                | jakarta.transaction.HeuristicRollbackException e) {
            RuntimeException translated = ExceptionTranslator.translateCause(e);
            throw translated != null ? translated : e;
        } catch (RuntimeException e) {
            if (e.getClass().getName().startsWith("io.quarkus.narayana")
                    || e.getClass().getName().startsWith("com.arjuna")) {
                RuntimeException translated = ExceptionTranslator.translateCause(e);
                throw translated != null ? translated : e;
            }
            throw e;
        }
    }

    @Interceptor
    @Transactional(Transactional.TxType.REQUIRED)
    @Priority(Interceptor.Priority.PLATFORM_BEFORE + 199)
    public static class Required extends CommitTranslationInterceptor {}

    @Interceptor
    @Transactional(Transactional.TxType.REQUIRES_NEW)
    @Priority(Interceptor.Priority.PLATFORM_BEFORE + 199)
    public static class RequiresNew extends CommitTranslationInterceptor {}
}
