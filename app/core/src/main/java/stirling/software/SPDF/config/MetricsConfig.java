package stirling.software.SPDF.config;

import java.util.List;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.config.MeterFilter;
import io.micrometer.core.instrument.config.MeterFilterReply;

@Configuration
public class MetricsConfig {

    // Only families whose tags have a fixed set of values; a tag per user or URL grows forever
    private static final List<String> ALLOWED_PREFIXES =
            List.of(
                    "stirling.",
                    "stirling_cluster_",
                    "payg.",
                    "http.server.requests",
                    "lettuce.command.completion",
                    "hikaricp.connections",
                    "logback.events",
                    "application.",
                    "jvm.",
                    "process.",
                    "system.",
                    "disk.");

    @Bean
    public MeterFilter meterFilter() {
        return new MeterFilter() {
            @Override
            public MeterFilterReply accept(Meter.Id id) {
                String name = id.getName();
                return "http.requests".equals(name)
                                || ALLOWED_PREFIXES.stream().anyMatch(name::startsWith)
                        ? MeterFilterReply.NEUTRAL
                        : MeterFilterReply.DENY;
            }
        };
    }
}
