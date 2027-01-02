package stirling.software.common.util;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import lombok.AccessLevel;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import jdk.management.VirtualThreadSchedulerMXBean;

/**
 * Frees virtual threads that all wait for a lock whose owner has no platform thread left to run on.
 *
 * @see <a href="https://github.com/spring-projects/spring-boot/issues/51463">Spring Boot 51463</a>
 */
@Slf4j
@RequiredArgsConstructor(access = AccessLevel.PACKAGE)
public final class VirtualThreadWatchdog {

    private static final int CALM_CHECKS = 20;
    private static final int MAX_WAKE_UPS = 1024;
    private static final int FEW_WAKE_UPS = 8;
    private static final int MAX_QUEUE_GROWTH = 1 << 17;
    private static final Runnable NOTHING = () -> {};
    private static final Runnable WAKE_UP = () -> Thread.startVirtualThread(NOTHING);
    private static final long WAIT_MILLIS = 1000;
    private static final long PAUSE_MILLIS = 500;
    private static final long IDLE_NANOS = TimeUnit.MILLISECONDS.toNanos(10);

    private final VirtualThreadSchedulerMXBean scheduler;
    private final int normal;
    private int most = 1024;
    private int calm;

    /** Call first thing, before anything can start a virtual thread. */
    public static void start() {
        try {
            VirtualThreadSchedulerMXBean scheduler =
                    ManagementFactory.getPlatformMXBean(VirtualThreadSchedulerMXBean.class);
            VirtualThreadWatchdog watchdog =
                    new VirtualThreadWatchdog(scheduler, scheduler.getParallelism());
            // Loads every class a rescue needs, as loading one during a freeze would block too
            watchdog.addThreads(new CountDownLatch(0));
            wakeOne();
            anyStuck(heldThreads(), heldThreads());
            startProbe().await(1, TimeUnit.MILLISECONDS);
            scheduler.setParallelism(watchdog.normal);
            Thread.ofPlatform().daemon().name("virtual-thread-watchdog").start(watchdog::run);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (LinkageError | RuntimeException e) {
            log.debug("Not watching for frozen virtual threads", e);
        }
    }

    private void run() {
        try {
            while (true) {
                try {
                    check();
                } catch (OutOfMemoryError e) {
                    // The system allows no more threads, so make do with these
                    most = Math.max(normal, scheduler.getPoolSize());
                    scheduler.setParallelism(most);
                }
                Thread.sleep(PAUSE_MILLIS);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    void check() throws InterruptedException {
        // Asking only when some wait lets spare platform threads time out
        if (scheduler.getQueuedVirtualThreadCount() > 0) {
            CountDownLatch ran = startProbe();
            if (!ran.await(WAIT_MILLIS, TimeUnit.MILLISECONDS)) {
                calm = 0;
                Map<Thread, Long> before = heldThreads();
                if (!ran.await(WAIT_MILLIS, TimeUnit.MILLISECONDS)
                        && anyStuck(before, heldThreads())) {
                    addThreads(ran);
                }
                return;
            }
        }
        if (scheduler.getParallelism() > normal && ++calm >= CALM_CHECKS) {
            int raised = scheduler.getParallelism();
            scheduler.setParallelism(normal);
            // Only now, as logging can need a lock that a frozen thread holds
            log.warn("Virtual threads had stopped; raising their limit to {} freed them", raised);
        }
    }

    private static CountDownLatch startProbe() {
        CountDownLatch ran = new CountDownLatch(1);
        Thread.startVirtualThread(ran::countDown);
        return ran;
    }

    /** Platform threads that run a virtual thread, with the CPU time each has used. */
    private static Map<Thread, Long> heldThreads() {
        ThreadMXBean threads = ManagementFactory.getThreadMXBean();
        Map<Thread, Long> held = new HashMap<>();
        for (Map.Entry<Thread, StackTraceElement[]> entry : Thread.getAllStackTraces().entrySet()) {
            Thread thread = entry.getKey();
            if (thread.getClass().getName().equals("jdk.internal.misc.CarrierThread")
                    && runsAVirtualThread(entry.getValue())) {
                held.put(thread, threads.getThreadCpuTime(thread.threadId()));
            }
        }
        return held;
    }

    /** Neither working nor asleep. The state alone won't do: waiting for a class is RUNNABLE. */
    private static boolean anyStuck(Map<Thread, Long> before, Map<Thread, Long> after) {
        for (Map.Entry<Thread, Long> entry : after.entrySet()) {
            Long earlier = before.get(entry.getKey());
            if (earlier != null
                    && entry.getValue() - earlier < IDLE_NANOS
                    && entry.getKey().getState() != Thread.State.TIMED_WAITING) {
                return true;
            }
        }
        return false;
    }

    private static boolean runsAVirtualThread(StackTraceElement[] stack) {
        for (StackTraceElement frame : stack) {
            if (frame.getClassName().equals("jdk.internal.vm.Continuation")) {
                return true;
            }
        }
        return false;
    }

    /** Enough for every waiting virtual thread to run at once. */
    private void addThreads(CountDownLatch ran) throws InterruptedException {
        int current = scheduler.getParallelism();
        long wanted = current + Math.max(current, scheduler.getQueuedVirtualThreadCount());
        int raised = Math.max(current, (int) Math.min(most, wanted));
        scheduler.setParallelism(raised);
        int pool = scheduler.getPoolSize();
        int held = scheduler.getMountedVirtualThreadCount();
        for (int i = 0;
                i < MAX_WAKE_UPS
                        && ran.getCount() > 0
                        && scheduler.getMountedVirtualThreadCount() < raised;
                i++) {
            wakeOne();
            if (i == FEW_WAKE_UPS) {
                growQueueUntilOneWakes(pool, held);
            }
        }
    }

    /** Raising the limit wakes no thread, and neither does work added to a queue in use. */
    private static void wakeOne() throws InterruptedException {
        // A new thread is given an unused queue, if there is one
        Thread.ofPlatform().daemon().start(WAKE_UP).join();
    }

    /** With every queue in use, only one that has to grow still wakes a thread. */
    private void growQueueUntilOneWakes(int pool, int held) {
        for (int i = 0;
                i < MAX_QUEUE_GROWTH
                        && scheduler.getPoolSize() == pool
                        && scheduler.getMountedVirtualThreadCount() <= held;
                i++) {
            Thread.startVirtualThread(NOTHING);
        }
    }
}
