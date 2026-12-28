package stirling.software.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import stirling.software.common.model.ApplicationProperties;

@Timeout(30)
class HeavyJobLimiterTest {

    static HeavyJobLimiter limiter(int limit) {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSystem().setHeavyJobLimit(limit);
        return new HeavyJobLimiter(properties);
    }

    @Test
    void isOffByDefaultAndForNegativeValues() {
        assertThat(new HeavyJobLimiter(new ApplicationProperties()).isEnabled()).isFalse();
        assertThat(limiter(-1).isEnabled()).isFalse();
        assertThat(limiter(1).isEnabled()).isTrue();
    }

    @Test
    void waitingJobsRunOldestFirstAndReportTheirPosition() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("running", null, 1000);
        List<String> order = new CopyOnWriteArrayList<>();
        CountDownLatch done = new CountDownLatch(3);
        for (int i = 0; i < 3; i++) {
            String id = "waiting-" + i;
            startAcquire(
                    limiter,
                    id,
                    () -> {
                        order.add(id);
                        limiter.release(null);
                        done.countDown();
                    });
            awaitPosition(limiter, id, i);
        }
        assertThat(limiter.getPosition("running")).isEqualTo(-1);

        limiter.release(null);

        assertThat(done.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(order).containsExactly("waiting-0", "waiting-1", "waiting-2");
        assertAllSlotsFree(limiter, 1);
    }

    @Test
    void usersTakeTurnsSoOneCannotKeepTheOthersOut() throws Exception {
        HeavyJobLimiter limiter = limiter(2);
        limiter.acquire("hog-a", "hog", 1000);
        limiter.acquire("hog-b", "hog", 1000);
        List<String> order = new CopyOnWriteArrayList<>();
        for (String id : List.of("hog-1", "hog-2", "hog-3", "ann-1", "ann-2", "bob-1")) {
            String owner = id.substring(0, 3);
            Thread.startVirtualThread(
                    () -> {
                        try {
                            limiter.acquire(id, owner, 10_000);
                            order.add(id);
                        } catch (Exception e) {
                            order.add("failed " + id);
                        }
                    });
            awaitWaiting(limiter, id);
        }
        assertThat(limiter.getPosition("ann-1")).isZero();
        assertThat(limiter.getPosition("bob-1")).isEqualTo(1);
        assertThat(limiter.getPosition("ann-2")).isEqualTo(2);

        for (int ran = 1; ran <= 6; ran++) {
            limiter.release(ran <= 2 ? "hog" : order.get(ran - 3).substring(0, 3));
            long end = System.nanoTime() + Duration.ofSeconds(5).toNanos();
            while (order.size() < ran && System.nanoTime() < end) {
                Thread.sleep(1);
            }
        }

        assertThat(order.subList(0, 3)).containsExactly("ann-1", "bob-1", "hog-1");
        assertThat(order).hasSize(6).doesNotHaveDuplicates();
        assertThat(order.stream().filter(id -> id.startsWith("hog")))
                .containsExactly("hog-1", "hog-2", "hog-3");
        limiter.release("hog");
        limiter.release("hog");
        assertAllSlotsFree(limiter, 2);
    }

    @Test
    void usersTakeTurnsWithASingleSlotToo() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("hog-0", "hog", 1000);
        List<String> order = new CopyOnWriteArrayList<>();
        CountDownLatch done = new CountDownLatch(5);
        for (String id : List.of("hog-1", "hog-2", "hog-3", "bob-1", "bob-2")) {
            String owner = id.substring(0, 3);
            Thread.startVirtualThread(
                    () -> {
                        try {
                            limiter.acquire(id, owner, 10_000);
                        } catch (Exception e) {
                            return;
                        }
                        order.add(id);
                        limiter.release(owner);
                        done.countDown();
                    });
            awaitWaiting(limiter, id);
        }

        limiter.release("hog");

        assertThat(done.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(order).containsExactly("bob-1", "hog-1", "bob-2", "hog-2", "hog-3");
        assertAllSlotsFree(limiter, 1);
    }

    @Test
    void newUsersCannotKeepPushingBackSomeoneWhoAlreadyHadATurn() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("ann-0", "ann", 1000);
        for (String id : List.of("new-0", "ann-1")) {
            startAcquire(limiter, id, id.substring(0, 3), () -> {});
            awaitWaiting(limiter, id);
        }
        limiter.release("ann");

        startAcquire(limiter, "newer-0", "newer", () -> {});
        awaitWaiting(limiter, "newer-0");

        assertThat(limiter.getPosition("ann-1")).isZero();
        assertThat(limiter.getPosition("newer-0")).isEqualTo(1);
        limiter.cancel("ann-1");
        limiter.cancel("newer-0");
        limiter.release("new");
        assertAllSlotsFree(limiter, 1);
    }

    /** Hundreds waiting must not make every hand-over slow. */
    @Test
    void longLinesStayQuick() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("running", "u", 1000);
        CountDownLatch done = new CountDownLatch(2000);
        for (int i = 0; i < 2000; i++) {
            String id = "job-" + i;
            String owner = "user-" + i % 50;
            Thread.startVirtualThread(
                    () -> {
                        try {
                            limiter.acquire(id, owner, 25_000);
                            limiter.release(owner);
                            done.countDown();
                        } catch (Exception e) {
                            // Counted as missing below
                        }
                    });
            if (i == 1999) {
                awaitWaiting(limiter, id);
            }
        }
        long start = System.nanoTime();
        limiter.release("u");
        assertThat(done.await(20, TimeUnit.SECONDS)).isTrue();
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(10));
    }

    @Test
    void timedOutJobLeavesTheLineWithoutTakingASlot() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("running", null, 1000);

        assertThatThrownBy(() -> limiter.acquire("late", null, 50))
                .isInstanceOf(TimeoutException.class);

        assertThat(limiter.getPosition("late")).isEqualTo(-1);
        limiter.release(null);
        assertAllSlotsFree(limiter, 1);
    }

    @Test
    void cancelledJobNeverRunsAndTheNextOneMovesUp() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        limiter.acquire("running", null, 1000);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        CountDownLatch failed = new CountDownLatch(1);
        Thread.ofVirtual()
                .start(
                        () -> {
                            try {
                                limiter.acquire("cancelled", null, 10_000);
                            } catch (Throwable e) {
                                failure.set(e);
                                failed.countDown();
                            }
                        });
        awaitPosition(limiter, "cancelled", 0);
        CountDownLatch nextRan = new CountDownLatch(1);
        startAcquire(limiter, "next", nextRan::countDown);
        awaitPosition(limiter, "next", 1);

        assertThat(limiter.cancel("cancelled")).isTrue();
        assertThat(limiter.cancel("cancelled")).isFalse();
        assertThat(limiter.cancel("running")).isFalse();

        assertThat(failed.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(failure.get()).isInstanceOf(CancellationException.class);
        assertThat(limiter.getPosition("next")).isZero();
        limiter.release(null);
        assertThat(nextRan.await(5, TimeUnit.SECONDS)).isTrue();
        limiter.release(null);
        assertAllSlotsFree(limiter, 1);
    }

    /** Timeouts, cancels and interrupts all race with slots being handed over. */
    @Test
    void neverRunsTooManyOrLosesASlotUnderRandomLoad() throws Exception {
        int limit = 3;
        HeavyJobLimiter limiter = limiter(limit);
        AtomicInteger running = new AtomicInteger();
        AtomicInteger most = new AtomicInteger();
        AtomicInteger ran = new AtomicInteger();
        AtomicInteger gaveUp = new AtomicInteger();
        int jobs = 20_000;
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < jobs; i++) {
                String id = "job-" + i;
                String owner = i % 5 == 0 ? null : "user-" + i % 5;
                var random = ThreadLocalRandom.current();
                int timeout = random.nextInt(1, 40);
                var job =
                        pool.submit(
                                () -> {
                                    try {
                                        limiter.acquire(id, owner, timeout);
                                    } catch (Exception e) {
                                        gaveUp.incrementAndGet();
                                        return;
                                    }
                                    try {
                                        most.accumulateAndGet(running.incrementAndGet(), Math::max);
                                        ran.incrementAndGet();
                                        Thread.yield();
                                    } finally {
                                        running.decrementAndGet();
                                        limiter.release(owner);
                                    }
                                });
                switch (random.nextInt(6)) {
                    case 0 -> pool.submit(() -> limiter.cancel(id));
                    case 1 -> pool.submit(() -> job.cancel(true));
                    default -> {}
                }
            }
        }

        assertThat(most.get()).isLessThanOrEqualTo(limit);
        assertThat(ran.get()).isPositive();
        assertThat(gaveUp.get()).isPositive();
        assertAllSlotsFree(limiter, limit);
    }

    static void assertAllSlotsFree(HeavyJobLimiter limiter, int limit) throws Exception {
        for (int i = 0; i < limit; i++) {
            limiter.acquire("free-" + i, null, 1);
        }
        assertThatThrownBy(() -> limiter.acquire("one-too-many", null, 1))
                .isInstanceOf(TimeoutException.class);
        for (int i = 0; i < limit; i++) {
            limiter.release(null);
        }
    }

    private static void awaitWaiting(HeavyJobLimiter limiter, String id)
            throws InterruptedException {
        long end = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (limiter.getPosition(id) < 0 && System.nanoTime() < end) {
            Thread.sleep(1);
        }
    }

    static void awaitPosition(HeavyJobLimiter limiter, String id, int position)
            throws InterruptedException {
        long end = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (limiter.getPosition(id) != position) {
            assertThat(System.nanoTime()).as("%s never reached %s", id, position).isLessThan(end);
            Thread.sleep(1);
        }
    }

    private static void startAcquire(HeavyJobLimiter limiter, String id, Runnable onSlot) {
        startAcquire(limiter, id, null, onSlot);
    }

    private static void startAcquire(
            HeavyJobLimiter limiter, String id, String owner, Runnable onSlot) {
        Thread.ofVirtual()
                .start(
                        () -> {
                            try {
                                limiter.acquire(id, owner, 10_000);
                            } catch (Exception e) {
                                return;
                            }
                            onSlot.run();
                        });
    }
}
