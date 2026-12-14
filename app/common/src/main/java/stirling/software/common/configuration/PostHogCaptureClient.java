package stirling.software.common.configuration;

import java.util.Map;

/**
 * Minimal PostHog capture client: the two operations {@code PostHogService} uses.
 *
 * <p>Property values must be JSON-shaped (String, Number, Boolean, Map, Collection, or null); null
 * map entries are dropped before sending, matching the previous SDK's wire behaviour. Capturing
 * after {@link #shutdown()} throws {@link IllegalStateException}.
 */
public interface PostHogCaptureClient {

    void capture(String distinctId, String event, Map<String, Object> properties);

    void shutdown();
}
