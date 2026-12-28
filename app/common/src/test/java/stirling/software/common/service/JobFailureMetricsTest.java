package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

import java.io.IOException;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.servlet.HandlerMapping;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Metrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

import stirling.software.common.model.ApplicationProperties;
import stirling.software.common.util.ExceptionUtils;
import stirling.software.common.util.FailureReason;

class JobFailureMetricsTest {

    private static final String URI = "/api/v1/general/rotate-pdf";

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final MockHttpServletRequest request = new MockHttpServletRequest();
    private final TaskManager taskManager = mock(TaskManager.class);
    private final JobExecutorService service =
            new JobExecutorService(
                    taskManager,
                    mock(FileStorage.class),
                    request,
                    mock(ResourceMonitor.class),
                    mock(JobQueue.class),
                    new HeavyJobLimiter(new ApplicationProperties()),
                    30000L,
                    "30m");

    @BeforeEach
    void setUp() {
        Metrics.addRegistry(registry);
        request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, URI);
    }

    @AfterEach
    void tearDown() {
        Metrics.removeRegistry(registry);
        service.shutdown();
    }

    private double failed(String reason) {
        Counter counter =
                registry.find("stirling.jobs.failed")
                        .tag("uri", URI)
                        .tag("reason", reason)
                        .counter();
        return counter == null ? 0 : counter.count();
    }

    private void runInBackground(Supplier<Object> work) {
        service.runJobGeneric(true, work);
        verify(taskManager, timeout(5000)).setError(anyString(), any());
    }

    @Test
    void backgroundFailuresAreCountedByToolAndReason() {
        runInBackground(
                () -> {
                    throw new RuntimeException(
                            ExceptionUtils.createPdfPasswordException(new IOException("x")));
                });
        assertEquals(1, failed("locked"));
    }

    @Test
    void backgroundJobsAnsweringAnErrorAreCounted() {
        runInBackground(() -> ResponseEntity.status(402).body("no credits"));
        assertEquals(1, failed("credits"));
    }

    @Test
    void successIsNotCounted() {
        service.runJobGeneric(true, () -> "fine");
        verify(taskManager, timeout(5000)).setComplete(anyString());
        // Counters other tests created show up in a new registry too, at zero
        assertEquals(
                0,
                registry.find("stirling.jobs.failed").tag("uri", URI).counters().stream()
                        .mapToDouble(Counter::count)
                        .sum());
    }

    @Test
    void swallowedFailuresLeaveTheirReasonOnTheRequest() {
        service.runJobGeneric(
                false,
                () -> {
                    throw new RuntimeException(
                            new IOException("Missing root object specification"));
                });
        assertEquals(FailureReason.DAMAGED, request.getAttribute(FailureReason.REQUEST_ATTRIBUTE));
    }
}
