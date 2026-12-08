package stirling.software.common.scheduling;

import java.time.Duration;

/** Runs {@code runnable} after {@code initialDelay}, then {@code interval} after each run ends. */
public record FixedDelayTask(Runnable runnable, Duration interval, Duration initialDelay) {

    public FixedDelayTask(Runnable runnable, Duration interval) {
        this(runnable, interval, Duration.ZERO);
    }
}
