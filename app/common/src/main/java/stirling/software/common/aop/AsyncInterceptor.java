package stirling.software.common.aop;

import java.lang.reflect.Method;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import io.quarkus.arc.Arc;

import jakarta.annotation.Priority;
import jakarta.enterprise.inject.literal.NamedLiteral;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.annotations.Async;
import stirling.software.common.util.Annotations;

/** Runs {@link Async} methods off the caller's thread; outermost, so @Transactional runs there. */
@Slf4j
@Async
@Interceptor
@Priority(Interceptor.Priority.PLATFORM_BEFORE)
public class AsyncInterceptor {

    private static final ExecutorService DEFAULT =
            Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name("task-", 1).factory());

    @AroundInvoke
    Object async(InvocationContext ctx) throws Exception {
        Method method = ctx.getMethod();
        Executor executor = executor(name(ctx));
        Class<?> returns = method.getReturnType();
        if (Future.class.isAssignableFrom(returns)) {
            CompletableFuture<Object> result = new CompletableFuture<>();
            executor.execute(
                    () -> {
                        try {
                            Object value = ctx.proceed();
                            if (value instanceof Future<?> f) {
                                result.complete(f.get());
                            } else {
                                result.complete(value);
                            }
                        } catch (Throwable t) {
                            result.completeExceptionally(t);
                        }
                    });
            return result;
        }
        executor.execute(
                () -> {
                    try {
                        ctx.proceed();
                    } catch (Throwable t) {
                        // Spring's SimpleAsyncUncaughtExceptionHandler logs and drops
                        log.error(
                                "Unexpected exception occurred invoking async method: {}",
                                method,
                                t);
                    }
                });
        return null;
    }

    private static String name(InvocationContext ctx) {
        Async onMethod = ctx.getMethod().getAnnotation(Async.class);
        if (onMethod != null) {
            return onMethod.value();
        }
        Async onType = Annotations.userClass(ctx.getTarget().getClass()).getAnnotation(Async.class);
        return onType == null ? "" : onType.value();
    }

    private static Executor executor(String name) {
        if (name.isEmpty()) {
            return DEFAULT;
        }
        var handle = Arc.container().instance(Executor.class, NamedLiteral.of(name));
        if (!handle.isAvailable()) {
            throw new IllegalStateException("No Executor bean named '" + name + "' for @Async");
        }
        return handle.get();
    }
}
