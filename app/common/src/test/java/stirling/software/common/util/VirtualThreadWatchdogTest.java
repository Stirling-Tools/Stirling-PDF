package stirling.software.common.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.io.InputStream;
import java.lang.invoke.MethodHandles;
import java.lang.management.ManagementFactory;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.LockSupport;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.parallel.Isolated;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import jdk.management.VirtualThreadSchedulerMXBean;

@Isolated
@Timeout(60)
class VirtualThreadWatchdogTest {

    // Not private, as a hidden copy of the class below is not one of our nest mates
    static CountDownLatch started;
    static CountDownLatch release;
    static final Object MONITOR = new Object();

    private final VirtualThreadSchedulerMXBean scheduler =
            ManagementFactory.getPlatformMXBean(VirtualThreadSchedulerMXBean.class);
    private final int normal = scheduler.getParallelism();
    private final AtomicBoolean busy = new AtomicBoolean(true);

    /** A thread that waits while a class initialises keeps its platform thread. */
    static class HoldsItsPlatformThread {
        static {
            started.countDown();
            try {
                release.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    /** The same, waiting for a monitor. */
    static class WaitsForAMonitor {
        static {
            started.countDown();
            synchronized (MONITOR) {
                release.countDown();
            }
        }
    }

    /** Initialised once, by an ordinary thread that waits for a monitor. */
    static class InitialisedByAnOrdinaryThread {
        static int value = 1;

        static {
            started.countDown();
            synchronized (MONITOR) {
                value++;
            }
        }
    }

    @BeforeEach
    void fewThreads() {
        scheduler.setParallelism(2);
        started = new CountDownLatch(2);
        release = new CountDownLatch(1);
    }

    @AfterEach
    void restore() throws InterruptedException {
        busy.set(false);
        release.countDown();
        scheduler.setParallelism(Math.max(normal, 128));
        waitUntilIdle();
        scheduler.setParallelism(normal);
    }

    /** Starting threads also wakes the pool, should a failed test have left it frozen. */
    private void waitUntilIdle() throws InterruptedException {
        for (int calm = 0; calm < 10; Thread.sleep(20)) {
            boolean idle =
                    scheduler.getMountedVirtualThreadCount() == 0
                            && scheduler.getQueuedVirtualThreadCount() == 0;
            calm = idle ? calm + 1 : 0;
            startEmptyThreads(idle ? 0 : 100);
        }
    }

    private static void startEmptyThreads(int count) {
        for (int i = 0; i < count; i++) {
            Thread.startVirtualThread(() -> {});
        }
    }

    private void spin() {
        while (busy.get()) {
            Thread.onSpinWait();
        }
    }

    /** All platform threads wait for a virtual thread that needs one of them. */
    private void freeze(int blocked, boolean monitor) throws Exception {
        String name = monitor ? "WaitsForAMonitor" : "HoldsItsPlatformThread";
        byte[] code;
        try (InputStream in =
                getClass().getResourceAsStream("VirtualThreadWatchdogTest$" + name + ".class")) {
            code = in.readAllBytes();
        }
        CountDownLatch owned = new CountDownLatch(1);
        Thread owner =
                Thread.startVirtualThread(
                        () -> {
                            synchronized (MONITOR) {
                                owned.countDown();
                                LockSupport.park();
                            }
                            release.countDown();
                        });
        assertThat(owned.await(10, TimeUnit.SECONDS)).isTrue();
        MethodHandles.Lookup lookup = MethodHandles.lookup();
        for (int i = 0; i < blocked; i++) {
            Thread.startVirtualThread(
                    () -> {
                        try {
                            lookup.defineHiddenClass(code, true);
                        } catch (IllegalAccessException e) {
                            throw new IllegalStateException(e);
                        }
                    });
        }
        assertThat(started.await(10, TimeUnit.SECONDS)).isTrue();
        LockSupport.unpark(owner);
        assertThat(release.await(1, TimeUnit.SECONDS)).as("still frozen").isFalse();
    }

    @ParameterizedTest
    @CsvSource({"2, true", "50, true", "2, false", "50, false"})
    void aFrozenServerRunsAgainAndThenGoesBackToItsNormalLimit(int blocked, boolean monitor)
            throws Exception {
        var watchdog = new VirtualThreadWatchdog(scheduler, 2);
        freeze(blocked, monitor);

        watchdog.check();

        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
        for (int i = 0; i < 20; i++) {
            assertThat(scheduler.getParallelism()).isGreaterThan(2);
            watchdog.check();
        }
        assertThat(scheduler.getParallelism()).isEqualTo(2);
    }

    @Test
    void aSecondFreezeIsFreedToo() throws Exception {
        var watchdog = new VirtualThreadWatchdog(scheduler, 2);
        freeze(50, true);
        watchdog.check();
        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
        waitUntilIdle();
        fewThreads();
        freeze(4, true);

        watchdog.check();

        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void aFreezeIsSeenWhileOtherThreadsAreBusy() throws Exception {
        Thread.ofPlatform().daemon().start(this::spin);
        scheduler.setParallelism(3);
        Thread.startVirtualThread(this::spin);
        freeze(2, true);

        new VirtualThreadWatchdog(scheduler, 3).check();

        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void threadsWaitingForAClassAreFreedToo() throws Exception {
        started = new CountDownLatch(1);
        CountDownLatch owned = new CountDownLatch(1);
        Thread owner =
                Thread.startVirtualThread(
                        () -> {
                            synchronized (MONITOR) {
                                owned.countDown();
                                LockSupport.park();
                            }
                            release.countDown();
                        });
        assertThat(owned.await(10, TimeUnit.SECONDS)).isTrue();
        Runnable use = () -> assertThat(InitialisedByAnOrdinaryThread.value).isEqualTo(2);
        Thread.ofPlatform().daemon().start(use);
        assertThat(started.await(10, TimeUnit.SECONDS)).isTrue();
        for (int i = 0; i < 5; i++) {
            Thread.startVirtualThread(use);
        }
        Thread.sleep(200);
        LockSupport.unpark(owner);
        assertThat(release.await(1, TimeUnit.SECONDS)).as("still frozen").isFalse();

        new VirtualThreadWatchdog(scheduler, 2).check();

        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void aFreezeIsFreedWithEveryQueueInUse() throws Exception {
        freeze(2, true);
        // Leaves room in each queue, so a few more tasks don't make it grow
        for (int i = 0; i < 3000; i++) {
            Thread.ofPlatform().start(() -> startEmptyThreads(3)).join();
        }

        new VirtualThreadWatchdog(scheduler, 2).check();

        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void aBusyServerKeepsItsLimitEvenWithSpareThreadsFromAnEarlierRescue() throws Exception {
        var watchdog = new VirtualThreadWatchdog(scheduler, 2);
        freeze(50, true);
        watchdog.check();
        assertThat(release.await(10, TimeUnit.SECONDS)).isTrue();
        scheduler.setParallelism(2);
        for (int i = 0; i < 100; i++) {
            Thread.startVirtualThread(this::spin);
        }

        watchdog.check();

        assertThat(scheduler.getParallelism()).isEqualTo(2);
    }

    @Test
    void aHealthyServerIsLeftAlone() throws Exception {
        VirtualThreadSchedulerMXBean healthy = mock(VirtualThreadSchedulerMXBean.class);

        new VirtualThreadWatchdog(healthy, 2).check();

        verify(healthy, never()).setParallelism(anyInt());
    }
}
