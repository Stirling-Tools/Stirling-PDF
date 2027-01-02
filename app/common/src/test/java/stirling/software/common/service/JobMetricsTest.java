package stirling.software.common.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.springframework.web.filter.ServerHttpObservationFilter.CURRENT_OBSERVATION_CONTEXT_ATTRIBUTE;
import static org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE;

import java.util.concurrent.TimeoutException;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.mock.web.MockHttpServletRequest;

import io.micrometer.core.instrument.Metrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

import stirling.software.common.model.job.JobResult;

class JobMetricsTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final MockHttpServletRequest request = new MockHttpServletRequest();
    private final TaskManager tasks = mock(TaskManager.class);
    private final JobExecutorService service =
            new JobExecutorService(tasks, null, request, null, null, 30000L, "30m");
    private final RuntimeException failure = new IllegalStateException(new TimeoutException());

    @BeforeEach
    void setUp() {
        Metrics.addRegistry(registry);
    }

    @AfterEach
    void tearDown() {
        Metrics.removeRegistry(registry);
        service.shutdown();
    }

    @Test
    void aFailedBackgroundJobIsCountedByToolAndReason() {
        request.setAttribute(BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/v1/tool");
        service.runJobGeneric(true, this::fail);

        verify(tasks, timeout(5000)).setError(any(), any());
        var failed = registry.get("stirling.jobs.failed").tags("uri", "/api/v1/tool");
        assertEquals(1, failed.tag("reason", "timeout").counter().count());
    }

    @Test
    void aFailureAnsweredByTheJobReachesTheHttpMetrics() {
        var context = new ServerRequestObservationContext(request, null);
        request.setAttribute(CURRENT_OBSERVATION_CONTEXT_ATTRIBUTE, context);

        service.runJobGeneric(false, this::fail);

        assertEquals(failure, context.getError());
    }

    @Test
    void aFinishedJobIsCountedOnce() {
        JobResult job = JobResult.createNew("job");
        job.completeWithResult("done");
        job.completeWithResult("done again");

        var finished = registry.get("stirling.jobs.finished").tag("outcome", "success");
        assertEquals(1, finished.timer().count());
    }

    private Object fail() {
        throw failure;
    }
}
