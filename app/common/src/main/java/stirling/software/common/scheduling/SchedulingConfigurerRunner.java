package stirling.software.common.scheduling;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import io.quarkus.arc.Arc;
import io.quarkus.arc.InstanceHandle;
import io.quarkus.runtime.ShutdownEvent;
import io.quarkus.runtime.StartupEvent;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.Conditions;

/** Starts tasks registered by active {@link SchedulingConfigurer} beans. */
@Slf4j
@ApplicationScoped
public class SchedulingConfigurerRunner {

    private ScheduledExecutorService scheduler;

    void start(@Observes StartupEvent event) {
        ScheduledTaskRegistrar registrar = new ScheduledTaskRegistrar();
        for (InstanceHandle<SchedulingConfigurer> h :
                Arc.container().listAll(SchedulingConfigurer.class)) {
            if (Conditions.isActive(h.getBean().getBeanClass())) {
                h.get().configureTasks(registrar);
            }
        }
        if (registrar.getFixedDelayTaskList().isEmpty()) {
            return;
        }
        scheduler =
                Executors.newSingleThreadScheduledExecutor(
                        Thread.ofPlatform().name("scheduling-configurer").daemon().factory());
        for (FixedDelayTask task : registrar.getFixedDelayTaskList()) {
            scheduler.scheduleWithFixedDelay(
                    () -> {
                        try {
                            task.runnable().run();
                        } catch (RuntimeException e) {
                            log.error("Unexpected error occurred in scheduled task", e);
                        }
                    },
                    task.initialDelay().toMillis(),
                    task.interval().toMillis(),
                    TimeUnit.MILLISECONDS);
        }
    }

    void stop(@Observes ShutdownEvent event) {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
    }
}
