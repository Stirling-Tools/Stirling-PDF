package stirling.software.common.util;

import java.util.Map;
import java.util.concurrent.Executor;

import org.slf4j.MDC;

import stirling.software.common.security.SecurityContext;
import stirling.software.common.security.SecurityContextHolder;

/** Copies the caller's MDC (and optionally its SecurityContext) onto the task's thread. */
public final class ContextPropagatingExecutor implements Executor {

    private final Executor delegate;
    private final boolean securityContext;

    public ContextPropagatingExecutor(Executor delegate, boolean securityContext) {
        this.delegate = delegate;
        this.securityContext = securityContext;
    }

    @Override
    public void execute(Runnable task) {
        Map<String, String> mdc = MDC.getCopyOfContextMap();
        SecurityContext ctx = securityContext ? SecurityContextHolder.getContext() : null;
        delegate.execute(
                () -> {
                    try {
                        if (mdc != null) MDC.setContextMap(mdc);
                        if (securityContext) SecurityContextHolder.setContext(ctx);
                        task.run();
                    } finally {
                        MDC.clear();
                        if (securityContext) SecurityContextHolder.clearContext();
                    }
                });
    }
}
