package stirling.software.SPDF.config;

import java.util.List;
import java.util.Locale;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.Tags;
import io.micrometer.core.instrument.binder.MeterBinder;
import io.micrometer.core.instrument.config.MeterFilter;
import io.micrometer.core.instrument.config.MeterFilterReply;

import stirling.software.common.service.JobQueue;
import stirling.software.common.service.TaskManager;
import stirling.software.common.util.ProcessExecutor;
import stirling.software.common.util.ProcessExecutor.Processes;

@Configuration
public class MetricsConfig {

    // Only families whose tags have a fixed set of values; a tag per user or file grows forever
    private static final List<String> KEPT_PREFIXES =
            List.of(
                    "application.",
                    "hikaricp.connections",
                    "http.requests",
                    "http.server.requests",
                    "jvm.",
                    "lettuce.command.completion",
                    "logback.events",
                    "process.",
                    "stirling.",
                    "system.");

    @Bean
    public MeterFilter meterFilter() {
        return new MeterFilter() {
            @Override
            public MeterFilterReply accept(Meter.Id id) {
                if (KEPT_PREFIXES.stream().anyMatch(id.getName()::startsWith)) {
                    return MeterFilterReply.NEUTRAL;
                }
                return MeterFilterReply.DENY;
            }
        };
    }

    /** What this node is working on and what is waiting for it. */
    @Bean
    public MeterBinder jobMetrics(JobQueue queue, TaskManager tasks) {
        return registry -> {
            registry.gauge("stirling.jobs.active", tasks, t -> t.getJobStats().getActiveJobs());
            registry.gauge("stirling.jobs.queued", queue, JobQueue::getQueuedJobCount);
            registry.more()
                    .counter("stirling.jobs.rejected", List.of(), queue, JobQueue::getRejectedJobs);
            for (Processes tool : Processes.values()) {
                Tags tag = Tags.of("tool", tool.name().toLowerCase(Locale.ROOT));
                registry.gauge(
                        "stirling.tool.processes.waiting", tag, tool, ProcessExecutor::waiting);
            }
        };
    }
}
