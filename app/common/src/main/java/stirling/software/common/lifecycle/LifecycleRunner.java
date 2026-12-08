package stirling.software.common.lifecycle;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import io.quarkus.arc.Arc;
import io.quarkus.arc.InstanceHandle;
import io.quarkus.runtime.ShutdownEvent;
import io.quarkus.runtime.StartupEvent;

import jakarta.annotation.Priority;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.Conditions;

/** Drives {@link SmartInitializingSingleton} and {@link SmartLifecycle} beans. */
@Slf4j
@ApplicationScoped
public class LifecycleRunner {

    private final List<SmartLifecycle> started = new ArrayList<>();

    // Late, like Spring's lifecycle start at the end of context refresh.
    void start(@Observes @Priority(Integer.MAX_VALUE - 100) StartupEvent event) {
        for (SmartInitializingSingleton s : active(SmartInitializingSingleton.class)) {
            s.afterSingletonsInstantiated();
        }
        List<SmartLifecycle> lifecycles = active(SmartLifecycle.class);
        lifecycles.sort(Comparator.comparingInt(SmartLifecycle::getPhase));
        for (SmartLifecycle l : lifecycles) {
            if (l.isAutoStartup() && !l.isRunning()) {
                l.start();
                synchronized (started) {
                    started.add(l);
                }
            }
        }
    }

    void stop(@Observes @Priority(1) ShutdownEvent event) {
        List<SmartLifecycle> toStop;
        synchronized (started) {
            toStop = new ArrayList<>(started);
            started.clear();
        }
        toStop.sort(Comparator.comparingInt(SmartLifecycle::getPhase).reversed());
        for (SmartLifecycle l : toStop) {
            try {
                if (l.isRunning()) {
                    l.stop();
                }
            } catch (RuntimeException e) {
                log.warn("Failed to stop lifecycle bean {}", l.getClass().getName(), e);
            }
        }
    }

    private static <T> List<T> active(Class<T> type) {
        List<T> out = new ArrayList<>();
        for (InstanceHandle<T> h : Arc.container().listAll(type)) {
            if (Conditions.isActive(h.getBean().getBeanClass())) {
                out.add(h.get());
            }
        }
        return out;
    }
}
