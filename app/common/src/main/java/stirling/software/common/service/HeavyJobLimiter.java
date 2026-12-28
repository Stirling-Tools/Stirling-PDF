package stirling.software.common.service;

import java.time.Duration;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

import org.springframework.stereotype.Service;

import stirling.software.common.model.ApplicationProperties;

/** Runs at most {@code system.heavyJobLimit} heavy jobs at once; the rest wait their turn. */
@Service
public class HeavyJobLimiter {

    /** Every slot stayed taken for as long as the job could wait. */
    public static class ServerBusyException extends Exception {
        ServerBusyException() {
            super("The server is busy with other large jobs, please try again later");
        }
    }

    private final int limit;
    private final Semaphore slots;
    // A user's jobs beyond the limit wait here, so a long line of them never blocks other users
    private final Map<String, Semaphore> slotsByUser = new ConcurrentHashMap<>();

    public HeavyJobLimiter(ApplicationProperties applicationProperties) {
        limit = applicationProperties.getSystem().getHeavyJobLimit();
        slots = new Semaphore(limit, true);
    }

    public boolean isEnabled() {
        return limit > 0;
    }

    /**
     * @param user whose turn it takes; null when users are not known
     */
    public <T> T run(String user, Duration maxWait, Callable<T> work) throws Exception {
        String key = Objects.requireNonNullElse(user, "");
        Semaphore userSlots = slotsByUser.computeIfAbsent(key, k -> new Semaphore(limit, true));
        long deadline = System.nanoTime() + maxWait.toNanos();
        acquire(userSlots, deadline);
        try {
            acquire(slots, deadline);
            try {
                return work.call();
            } finally {
                slots.release();
            }
        } finally {
            userSlots.release();
            if (userSlots.availablePermits() == limit && !userSlots.hasQueuedThreads()) {
                slotsByUser.remove(key, userSlots);
            }
        }
    }

    private static void acquire(Semaphore semaphore, long deadline)
            throws InterruptedException, ServerBusyException {
        if (!semaphore.tryAcquire(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) {
            throw new ServerBusyException();
        }
    }
}
