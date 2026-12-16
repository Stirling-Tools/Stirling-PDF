package stirling.software.SPDF.config;

import java.util.List;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.config.MeterFilter;
import io.micrometer.core.instrument.config.MeterFilterReply;

@Configuration
public class MetricsConfig {

    // Keep explicit app meters plus finite infrastructure families enabled. The old
    // blanket deny hid cluster and JVM metrics even when their binders were on.
    static final List<String> ALLOWED_PREFIXES =
            List.of(
                    "stirling.mcp.",
                    "stirling.cluster.",
                    "stirling_cluster_",
                    "jvm.",
                    "process.",
                    "system.",
                    "jdbc.",
                    "hikaricp.");

    @Bean
    public MeterFilter meterFilter() {
        return new MeterFilter() {
            @Override
            public MeterFilterReply accept(Meter.Id id) {
                String name = id.getName();
                if ("http.requests".equals(name)
                        || ALLOWED_PREFIXES.stream().anyMatch(name::startsWith)) {
                    return MeterFilterReply.NEUTRAL;
                }
                return MeterFilterReply.DENY;
            }
        };
    }
}
