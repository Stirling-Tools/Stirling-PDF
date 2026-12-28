package stirling.software.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Semaphore;
import java.util.function.BooleanSupplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResponse;
import stirling.software.common.service.HeavyJobLimiter.ServerBusyException;

@Timeout(30)
class HeavyJobLimiterTest {

    private static final Duration LONG = Duration.ofSeconds(20);

    private final TaskManager taskManager = mock(TaskManager.class);
    private final List<String> started = new CopyOnWriteArrayList<>();
    private final Semaphore mayFinish = new Semaphore(0);

    @AfterEach
    void finishAll() {
        mayFinish.release(1000);
    }

    private static HeavyJobLimiter limiter(int limit) {
        ApplicationProperties properties = new ApplicationProperties();
        properties.getSystem().setHeavyJobLimit(limit);
        return new HeavyJobLimiter(properties);
    }

    private JobExecutorService service(HeavyJobLimiter limiter) {
        return new JobExecutorService(
                taskManager,
                mock(FileStorage.class),
                null,
                mock(ResourceMonitor.class),
                mock(JobQueue.class),
                limiter,
                30_000L,
                "30m");
    }

    private static void await(BooleanSupplier condition) {
        long deadline = System.nanoTime() + LONG.toNanos();
        while (!condition.getAsBoolean()) {
            assertThat(System.nanoTime()).isLessThan(deadline);
            Thread.onSpinWait();
        }
    }

    private String blockUntilReleased(String name) {
        started.add(name);
        mayFinish.acquireUninterruptibly();
        return name;
    }

    private void submit(HeavyJobLimiter limiter, String user) {
        Thread thread =
                Thread.startVirtualThread(
                        () -> {
                            try {
                                limiter.run(user, LONG, () -> blockUntilReleased(user));
                            } catch (Exception e) {
                                started.add(e.toString());
                            }
                        });
        // Running, or waiting for a turn
        await(() -> thread.getState().name().endsWith("WAITING"));
    }

    @Test
    void usersTakeTurnsAndNeverMoreThanTheLimitRun() {
        HeavyJobLimiter limiter = limiter(2);
        for (int i = 0; i < 10; i++) submit(limiter, "alice");
        submit(limiter, "bob");
        assertThat(started).containsExactly("alice", "alice");

        mayFinish.release();
        await(() -> started.size() == 3);
        assertThat(started).containsExactly("alice", "alice", "bob");
    }

    @Test
    void aJobThatFailsGivesItsSlotBackAndOneWithoutASlotIsTurnedAway() throws Exception {
        HeavyJobLimiter limiter = limiter(1);
        assertThatThrownBy(
                        () ->
                                limiter.run(
                                        null,
                                        LONG,
                                        () -> {
                                            throw new IllegalStateException("broken file");
                                        }))
                .hasMessage("broken file");
        submit(limiter, null);

        assertThatThrownBy(() -> limiter.run(null, Duration.ofMillis(50), () -> "never"))
                .isInstanceOf(ServerBusyException.class);
    }

    @Test
    void aBusyServerAnswers503() throws Exception {
        HeavyJobLimiter busy = mock(HeavyJobLimiter.class);
        when(busy.isEnabled()).thenReturn(true);
        when(busy.run(any(), any(), any())).thenThrow(new ServerBusyException());

        ResponseEntity<?> response =
                service(busy).runJobGeneric(false, () -> "never", -1, false, 1, true);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("60");
        assertThat(response.getBody().toString()).contains("busy with other large jobs");
    }

    @Test
    void onlyHeavyJobsWaitAndWithALimitNoToolHoldsAVirtualThread() {
        JobExecutorService limited = service(limiter(1));
        limited.runJobGeneric(true, () -> blockUntilReleased("heavy"), -1, false, 1, true);
        await(() -> !started.isEmpty());

        assertThat(limited.runJobGeneric(false, () -> Thread.currentThread().isVirtual()).getBody())
                .isEqualTo(false);
        assertThat(
                        service(limiter(0))
                                .runJobGeneric(false, () -> Thread.currentThread().isVirtual())
                                .getBody())
                .isEqualTo(true);
    }

    @Test
    void aJobCancelledWhileItWaitsNeverRuns() {
        JobExecutorService limited = service(limiter(1));
        limited.runJobGeneric(true, () -> blockUntilReleased("first"), -1, false, 1, true);
        await(() -> !started.isEmpty());
        ResponseEntity<?> second =
                limited.runJobGeneric(true, () -> blockUntilReleased("second"), -1, false, 1, true);
        String jobId = ((JobResponse<?>) second.getBody()).getJobId();
        when(taskManager.isComplete(jobId)).thenReturn(true);

        mayFinish.release();

        verify(taskManager, timeout(5000)).setError(eq(jobId), eq("Job was cancelled by user"));
        verify(taskManager, never()).setComplete(jobId);
        assertThat(started).containsExactly("first");
    }
}
