package stirling.software.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import stirling.software.common.model.job.JobResponse;

@Timeout(30)
class JobExecutorServiceHeavyJobTest {

    private final TaskManager taskManager = mock(TaskManager.class);
    private final CountDownLatch finish = new CountDownLatch(1);
    private HeavyJobLimiter limiter;
    private JobExecutorService service;

    private void create(int limit) {
        limiter = HeavyJobLimiterTest.limiter(limit);
        service =
                new JobExecutorService(
                        taskManager,
                        mock(FileStorage.class),
                        null,
                        mock(ResourceMonitor.class),
                        mock(JobQueue.class),
                        limiter,
                        30_000L,
                        "30m");
    }

    @AfterEach
    void tearDown() {
        finish.countDown();
        service.shutdown();
    }

    @Test
    void withNoLimitWorkStaysOnVirtualThreadsAndNeverWaits() throws Exception {
        create(0);
        startBlockedHeavyJobs(5);
        assertThat(run(true, () -> Thread.currentThread().isVirtual(), 5000).getBody())
                .isEqualTo(true);
    }

    @Test
    void withALimitEveryToolRunsOffTheVirtualThreads() {
        create(1);
        assertThat(run(true, () -> Thread.currentThread().isVirtual(), 5000).getBody())
                .isEqualTo(false);
        assertThat(run(false, () -> Thread.currentThread().isVirtual(), 5000).getBody())
                .isEqualTo(false);
    }

    @Test
    void lightJobsRunWhileEveryHeavySlotIsTaken() throws Exception {
        create(2);
        startBlockedHeavyJobs(2);
        assertThat(run(false, () -> "light", 5000).getBody()).isEqualTo("light");
    }

    @Test
    void syncHeavyJobThatNeverGetsATurnIsToldToRetry() throws Exception {
        create(1);
        startBlockedHeavyJobs(1);
        AtomicBoolean ran = new AtomicBoolean();

        ResponseEntity<?> response = run(true, () -> ran.getAndSet(true), 100);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("60");
        assertThat(response.getBody().toString()).contains("busy with other large jobs");
        assertThat(ran).isFalse();
    }

    @Test
    void asyncHeavyJobWaitsThenRuns() throws Exception {
        create(1);
        startBlockedHeavyJobs(1);

        String jobId = startAsync(() -> "result", 10_000);

        HeavyJobLimiterTest.awaitPosition(limiter, jobId, 0);
        verify(taskManager, never()).setComplete(jobId);
        finish.countDown();
        verify(taskManager, timeout(5000)).setResult(jobId, "result");
        verify(taskManager, timeout(5000)).setComplete(jobId);
    }

    @Test
    void asyncHeavyJobThatNeverGetsATurnFails() throws Exception {
        create(1);
        startBlockedHeavyJobs(1);

        String jobId = startAsync(() -> "result", 100);

        verify(taskManager, timeout(5000)).setError(eq(jobId), anyString());
        verify(taskManager, never()).setComplete(jobId);
    }

    @Test
    void cancelledWhileWaitingNeverRunsOrOverwritesTheReason() throws Exception {
        create(1);
        startBlockedHeavyJobs(1);
        AtomicBoolean ran = new AtomicBoolean();
        String jobId = startAsync(() -> ran.getAndSet(true), 10_000);
        HeavyJobLimiterTest.awaitPosition(limiter, jobId, 0);

        assertThat(limiter.cancel(jobId)).isTrue();
        finish.countDown();

        assertThat(run(true, () -> "next", 5000).getBody()).isEqualTo("next");
        assertThat(ran).isFalse();
        verify(taskManager, never()).setError(eq(jobId), any());
        verify(taskManager, never()).setComplete(jobId);
    }

    @Test
    void stuckJobGivesItsSlotBackWhenItTimesOut() throws Exception {
        create(1);
        assertThat(run(true, this::blockUntilFinished, 100).getStatusCode())
                .isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);

        assertThat(run(true, () -> "next", 5000).getBody()).isEqualTo("next");

        finish.countDown();
        HeavyJobLimiterTest.assertAllSlotsFree(limiter, 1);
    }

    @Test
    void jobCancelledJustAsItsTurnComesDoesNotRun() throws Exception {
        create(1);
        when(taskManager.isComplete(anyString())).thenReturn(true);
        AtomicBoolean ran = new AtomicBoolean();

        String jobId = startAsync(() -> ran.getAndSet(true), 5000);

        verify(taskManager, timeout(5000)).isComplete(jobId);
        assertThat(run(true, () -> "next", 5000).getBody()).isEqualTo("next");
        assertThat(ran).isFalse();
        verify(taskManager, never()).setComplete(jobId);
    }

    @Test
    void waitingJobIsMarkedFailedWithAReasonWhenTheServerStops() throws Exception {
        create(1);
        startBlockedHeavyJobs(1);
        String jobId = startAsync(() -> "result", 20_000);
        HeavyJobLimiterTest.awaitPosition(limiter, jobId, 0);

        finishAfter(6500);
        service.shutdown();

        verify(taskManager, timeout(5000)).setError(eq(jobId), contains("server stopped"));
        verify(taskManager, never()).setComplete(jobId);
    }

    @Test
    void failedJobsGiveTheirSlotBack() throws Exception {
        create(1);
        for (int i = 0; i < 5; i++) {
            run(
                    true,
                    () -> {
                        throw new RuntimeException("broken file");
                    },
                    5000);
        }
        assertThat(run(true, () -> "next", 5000).getBody()).isEqualTo("next");
        HeavyJobLimiterTest.assertAllSlotsFree(limiter, 1);
    }

    private ResponseEntity<?> run(boolean heavy, Supplier<Object> work, long timeoutMs) {
        return service.runJobGeneric(false, work, timeoutMs, false, 1, heavy);
    }

    private String startAsync(Supplier<Object> work, long timeoutMs) {
        return ((JobResponse<?>)
                        service.runJobGeneric(true, work, timeoutMs, false, 1, true).getBody())
                .getJobId();
    }

    private void startBlockedHeavyJobs(int count) throws InterruptedException {
        CountDownLatch started = new CountDownLatch(count);
        for (int i = 0; i < count; i++) {
            Thread.startVirtualThread(
                    () ->
                            run(
                                    true,
                                    () -> {
                                        started.countDown();
                                        return blockUntilFinished();
                                    },
                                    20_000));
        }
        assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
    }

    private void finishAfter(long millis) {
        Thread.startVirtualThread(
                () -> {
                    try {
                        Thread.sleep(millis);
                    } catch (InterruptedException e) {
                        return;
                    }
                    finish.countDown();
                });
    }

    private Object blockUntilFinished() {
        boolean interrupted = false;
        while (true) {
            try {
                finish.await();
                break;
            } catch (InterruptedException e) {
                interrupted = true;
            }
        }
        if (interrupted) {
            Thread.currentThread().interrupt();
        }
        return "finished";
    }
}
