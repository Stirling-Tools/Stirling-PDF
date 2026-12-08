package stirling.software.proprietary.config;

import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Named;
import jakarta.inject.Singleton;

import stirling.software.common.util.ContextPropagatingExecutor;

/** Named executors for {@code @Async("...")}; virtual threads with MDC propagation. */
@ApplicationScoped
public class AsyncConfig {

    private ExecutorService auditExecutorService;
    private ExecutorService aiStreamExecutorService;

    @Produces
    @Singleton
    @Named("auditExecutor")
    public Executor auditExecutor() {
        auditExecutorService = Executors.newVirtualThreadPerTaskExecutor();
        return new ContextPropagatingExecutor(auditExecutorService, false);
    }

    /** Propagates the request's SecurityContext onto background AI-orchestration threads. */
    @Produces
    @Singleton
    @Named("aiStreamExecutor")
    public Executor aiStreamExecutor() {
        aiStreamExecutorService = Executors.newVirtualThreadPerTaskExecutor();
        return new ContextPropagatingExecutor(aiStreamExecutorService, true);
    }

    @PreDestroy
    void shutdown() {
        if (auditExecutorService != null) auditExecutorService.shutdownNow();
        if (aiStreamExecutorService != null) aiStreamExecutorService.shutdownNow();
    }
}
