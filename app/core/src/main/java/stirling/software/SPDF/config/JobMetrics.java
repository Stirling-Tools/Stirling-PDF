package stirling.software.SPDF.config;

import org.springframework.stereotype.Component;

import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;

import lombok.RequiredArgsConstructor;

import stirling.software.common.service.JobQueue;
import stirling.software.common.service.TaskManager;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.ProcessExecutor.Processes;

/** What this node is working on and what is waiting for it. */
@Component
@RequiredArgsConstructor
public class JobMetrics implements MeterBinder {

    private final JobQueue jobQueue;
    private final TaskManager taskManager;

    @Override
    public void bindTo(MeterRegistry registry) {
        Gauge.builder("stirling.jobs.active", taskManager, t -> t.getJobStats().getActiveJobs())
                .description("Background jobs started on this node and not finished")
                .register(registry);
        Gauge.builder("stirling.jobs.queued", jobQueue, JobQueue::getQueuedJobCount)
                .description("Background jobs held back until this node has resources")
                .register(registry);
        Gauge.builder("stirling.jobs.queue.capacity", jobQueue, JobQueue::getQueueCapacity)
                .description("How many jobs may wait before new ones are refused")
                .register(registry);
        FunctionCounter.builder("stirling.jobs.rejected", jobQueue, JobQueue::getRejectedJobs)
                .description("Background jobs refused because the queue was full")
                .register(registry);
        for (Processes tool : Processes.values()) {
            String name = tool.name().toLowerCase(java.util.Locale.ROOT);
            Gauge.builder("stirling.tool.processes.running", () -> ProcessExecutor.running(tool))
                    .description("Command-line tools running now")
                    .tag("tool", name)
                    .register(registry);
            Gauge.builder("stirling.tool.processes.waiting", () -> ProcessExecutor.waiting(tool))
                    .description("Runs waiting for a free slot of this tool")
                    .tag("tool", name)
                    .register(registry);
        }
    }
}
