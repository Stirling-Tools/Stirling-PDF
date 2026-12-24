package stirling.software.SPDF.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

import stirling.software.common.model.job.JobStats;
import stirling.software.common.service.JobQueue;
import stirling.software.common.service.TaskManager;

class JobMetricsTest {

    @Test
    void reportsLiveJobAndQueueNumbers() {
        JobQueue queue = mock(JobQueue.class);
        TaskManager tasks = mock(TaskManager.class);
        when(queue.getQueuedJobCount()).thenReturn(3);
        when(queue.getQueueCapacity()).thenReturn(10);
        when(queue.getRejectedJobs()).thenReturn(2);
        when(tasks.getJobStats()).thenReturn(JobStats.builder().activeJobs(5).build());

        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        new JobMetrics(queue, tasks).bindTo(registry);

        assertEquals(5, registry.get("stirling.jobs.active").gauge().value());
        assertEquals(3, registry.get("stirling.jobs.queued").gauge().value());
        assertEquals(10, registry.get("stirling.jobs.queue.capacity").gauge().value());
        assertEquals(2, registry.get("stirling.jobs.rejected").functionCounter().count());
        assertEquals(
                0,
                registry.get("stirling.tool.processes.waiting")
                        .tag("tool", "tesseract")
                        .gauge()
                        .value());
    }
}
