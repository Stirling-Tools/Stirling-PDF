package stirling.software.common.service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.springframework.stereotype.Service;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.model.ApplicationProperties;

/**
 * Lets only a set number of heavy jobs run at once. The rest wait, and users take turns, so nobody
 * can keep the others out by sending many jobs.
 */
@Service
@Slf4j
public class HeavyJobLimiter {

    private record Waiter(String owner, CompletableFuture<Void> turn) {}

    private final int limit;
    private final Map<String, Waiter> waiting = new LinkedHashMap<>();
    private final Map<String, Integer> runningByOwner = new HashMap<>();
    private final Map<String, Long> lastTurnByOwner = new HashMap<>();
    private long turns;
    private int running;

    public HeavyJobLimiter(ApplicationProperties applicationProperties) {
        this.limit = Math.max(0, applicationProperties.getSystem().getHeavyJobLimit());
        if (limit > 0) {
            log.info("At most {} heavy jobs run at once", limit);
        }
    }

    public boolean isEnabled() {
        return limit > 0;
    }

    /**
     * Waits for a free slot. Every normal return must be paired with one {@link #release}.
     *
     * @param owner whose turn it takes; null when users are not known, which makes it first come,
     *     first served
     * @throws TimeoutException if no slot came free in time
     * @throws CancellationException if the job was cancelled while it waited
     */
    public void acquire(String jobId, String owner, long timeoutMs)
            throws InterruptedException, TimeoutException {
        CompletableFuture<Void> turn = new CompletableFuture<>();
        synchronized (this) {
            if (running < limit) {
                start(owner);
                return;
            }
            // Ahead of whoever just had a turn, but not of those who have waited since before
            lastTurnByOwner.putIfAbsent(owner, turns - 1);
            waiting.put(jobId, new Waiter(owner, turn));
        }
        try {
            turn.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            if (stopWaiting(jobId)) {
                throw e;
            }
            // Its turn came, or it was cancelled, in the same instant
            turn.join();
        } catch (InterruptedException e) {
            if (!stopWaiting(jobId) && !turn.isCancelled()) {
                release(owner);
            }
            throw e;
        } catch (ExecutionException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Frees the slot and gives it to the next waiting job. */
    public synchronized void release(String owner) {
        running--;
        runningByOwner.computeIfPresent(owner, (o, count) -> count > 1 ? count - 1 : null);
        List<String> line = inTurnOrder();
        if (!line.isEmpty()) {
            Waiter next = waiting.remove(line.getFirst());
            start(next.owner());
            next.turn().complete(null);
        } else {
            lastTurnByOwner.keySet().retainAll(runningByOwner.keySet());
        }
    }

    /** Position in the line, 0 being next, or -1 if the job is not waiting. */
    public synchronized int getPosition(String jobId) {
        return waiting.containsKey(jobId) ? inTurnOrder().indexOf(jobId) : -1;
    }

    /** Takes a waiting job out of the line. Returns false if it was not waiting. */
    public synchronized boolean cancel(String jobId) {
        Waiter waiter = waiting.remove(jobId);
        return waiter != null && waiter.turn().cancel(false);
    }

    private synchronized boolean stopWaiting(String jobId) {
        return waiting.remove(jobId) != null;
    }

    private void start(String owner) {
        running++;
        runningByOwner.merge(owner, 1, Integer::sum);
        lastTurnByOwner.put(owner, ++turns);
    }

    /** Fewest jobs of the same owner ahead, then whose owner's last turn is longest ago. */
    private List<String> inTurnOrder() {
        Map<String, Integer> ahead = new HashMap<>(runningByOwner);
        Map<String, Integer> ranks = new HashMap<>();
        waiting.forEach(
                (jobId, waiter) -> ranks.put(jobId, ahead.merge(waiter.owner(), 1, Integer::sum)));
        List<String> line = new ArrayList<>(waiting.keySet());
        line.sort(
                Comparator.<String>comparingInt(ranks::get)
                        .thenComparingLong(id -> lastTurnByOwner.get(waiting.get(id).owner())));
        return line;
    }
}
