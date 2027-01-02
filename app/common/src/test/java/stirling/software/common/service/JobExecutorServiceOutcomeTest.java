package stirling.software.common.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import stirling.software.common.cluster.inprocess.InProcessClusterBackplane;
import stirling.software.common.cluster.inprocess.InProcessJobStore;
import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.model.job.JobResponse;
import stirling.software.common.util.JobContext;

/** What a background job tells its request about how it ended. */
class JobExecutorServiceOutcomeTest {

    private final MockHttpServletRequest request = new MockHttpServletRequest();
    private final ResourceMonitor resources = mock(ResourceMonitor.class);
    private final JobQueue queue = mock(JobQueue.class);
    private final TaskManager tasks =
            new TaskManager(
                    mock(FileStorage.class),
                    new InProcessJobStore(),
                    new InProcessClusterBackplane(new ApplicationProperties()));
    private final JobExecutorService service =
            new JobExecutorService(
                    tasks, mock(FileStorage.class), request, resources, queue, 60_000, "30m");

    @AfterEach
    void stop() {
        service.shutdown();
        tasks.shutdown();
    }

    @SuppressWarnings("unchecked")
    private CompletableFuture<Boolean> outcome() {
        return (CompletableFuture<Boolean>)
                request.getAttribute(JobExecutorService.JOB_OUTCOME_ATTR);
    }

    private boolean outcomeOf(Supplier<Object> work) throws Exception {
        service.runJobGeneric(true, work, 500);
        return outcome().get(10, TimeUnit.SECONDS);
    }

    @Test
    void saysHowTheJobEnded() throws Exception {
        assertThat(outcomeOf(() -> "done")).isTrue();
        assertThat(outcomeOf(() -> ResponseEntity.badRequest().build())).isFalse();
        assertThat(
                        outcomeOf(
                                () -> {
                                    throw new IllegalStateException("broken file");
                                }))
                .isFalse();
        assertThat(
                        outcomeOf(
                                () -> {
                                    try {
                                        Thread.sleep(5_000);
                                    } catch (InterruptedException e) {
                                        Thread.currentThread().interrupt();
                                    }
                                    return "too late";
                                }))
                .isFalse();
    }

    @Test
    void aFailureWithoutAMessageIsStillAFailure() throws Exception {
        assertThat(
                        outcomeOf(
                                () -> {
                                    throw new IllegalStateException();
                                }))
                .isFalse();
    }

    @Test
    void waitsForTheJobAndCountsACancelledOneThatStillFinished() throws Exception {
        CountDownLatch finish = new CountDownLatch(1);
        ResponseEntity<?> response =
                service.runJobGeneric(
                        true,
                        () -> {
                            try {
                                finish.await();
                            } catch (InterruptedException e) {
                                Thread.currentThread().interrupt();
                            }
                            return "done";
                        });
        assertThat(outcome()).isNotDone();

        tasks.setError(((JobResponse<?>) response.getBody()).getJobId(), "Cancelled by user");
        finish.countDown();

        assertThat(outcome().get(10, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void aCancelledJobWithoutAResultFailed() throws Exception {
        assertThat(
                        outcomeOf(
                                () -> {
                                    tasks.setError(JobContext.getJobId(), "Cancelled by user");
                                    throw new IllegalStateException("stopped");
                                }))
                .isFalse();
    }

    @Test
    void aJobTheQueueRefusesFailed() {
        when(resources.shouldQueueJob(anyInt())).thenReturn(true);
        when(queue.queueJob(anyString(), anyInt(), any(), anyLong()))
                .thenReturn(
                        CompletableFuture.failedFuture(
                                new RejectedExecutionException("Job queue full")));

        service.runJobGeneric(true, () -> "never", 1_000, true, 80);

        assertThat(outcome()).isCompletedWithValue(false);
    }

    @Test
    void aJobRefusedAtShutdownFailed() {
        service.shutdown();

        service.runJobGeneric(true, () -> "never");

        assertThat(outcome()).isCompletedWithValue(false);
    }

    @Test
    void aJobTheClientWaitsForHasNone() {
        service.runJobGeneric(false, () -> "done");

        assertThat(outcome()).isNull();
    }
}
