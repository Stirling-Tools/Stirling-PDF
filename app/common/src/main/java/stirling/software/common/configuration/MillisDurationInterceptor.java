package stirling.software.common.configuration;

import java.time.Duration;

import io.smallrye.config.ConfigSourceInterceptor;
import io.smallrye.config.ConfigSourceInterceptorContext;
import io.smallrye.config.ConfigValue;

import jakarta.annotation.Priority;

/**
 * Serves {@code <key>.ms-duration} as an ISO-8601 duration of the millisecond number at {@code
 * <key>}, so {@code @Scheduled(every = "${x-ms.ms-duration:5s}")} reads Spring-era ms settings.
 */
@Priority(io.smallrye.config.Priorities.APPLICATION + 100)
public class MillisDurationInterceptor implements ConfigSourceInterceptor {

    static final String SUFFIX = ".ms-duration";

    @Override
    public ConfigValue getValue(ConfigSourceInterceptorContext context, String name) {
        if (!name.endsWith(SUFFIX)) {
            return context.proceed(name);
        }
        ConfigValue base = context.proceed(name.substring(0, name.length() - SUFFIX.length()));
        if (base == null || base.getValue() == null || base.getValue().isBlank()) {
            return null;
        }
        String raw = base.getValue().trim();
        String value =
                raw.matches("\\d+") ? Duration.ofMillis(Long.parseLong(raw)).toString() : raw;
        return base.withName(name).withValue(value);
    }
}
