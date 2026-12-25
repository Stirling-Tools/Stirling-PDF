package stirling.software.common.model.job;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.LocalDateTime;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import io.micrometer.core.instrument.Metrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

class JobResultMetricsTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

    @BeforeEach
    void register() {
        Metrics.addRegistry(registry);
    }

    @AfterEach
    void unregister() {
        Metrics.removeRegistry(registry);
    }

    @Test
    void countsEachJobOnceByOutcome() {
        JobResult ok = JobResult.createNew("ok");
        ok.completeWithResult("done");
        ok.completeWithResult("done again");
        JobResult.createNew("bad").failWithError("boom");

        assertEquals(1, finished("success"));
        assertEquals(1, finished("error"));
    }

    @Test
    void countsAJobWhoseClockWasSetBack() {
        JobResult job = JobResult.createNew("job");
        job.setCreatedAt(LocalDateTime.now().plusHours(1));
        job.completeWithResult("done");

        assertEquals(1, finished("success"));
    }

    private long finished(String outcome) {
        return registry.get("stirling.jobs.finished").tag("outcome", outcome).timer().count();
    }
}
